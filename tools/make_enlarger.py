"""Makes models/enlarge-x4.onnx from Real-ESRGAN's own published weights (realesr-general-x4v3.pth, BSD 3-clause),
without PyTorch: the weights are read straight from the .pth file and written into an ONNX graph of the same small
network (SRVGGNetCompact: a 3x3 convolution and PReLU, 32 more of them, a last convolution to 48 channels, pixel
shuffle by 4, plus the photo enlarged by nearest neighbour).

    python -I tools/make_enlarger.py realesr-general-x4v3.pth models/enlarge-x4.onnx

Needs: numpy, onnx. The .pth comes from
https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth
"""
import hashlib
import pickle
import sys
import zipfile

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

PTH_SHA256 = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
DTYPES = {"FloatStorage": np.float32, "HalfStorage": np.float16, "DoubleStorage": np.float64, "LongStorage": np.int64}


def read_pth(path):
    """The tensors in a PyTorch zip file, as numpy arrays, read without PyTorch."""
    z = zipfile.ZipFile(path)
    root = z.namelist()[0].split("/")[0]

    class Storage:
        def __init__(self, kind, key):
            self.data = np.frombuffer(z.read(f"{root}/data/{key}"), dtype=DTYPES[kind])

    def rebuild(storage, offset, size, stride, *_):
        if not size:
            return storage.data[offset:offset + 1].reshape(())
        item = storage.data.itemsize
        return np.lib.stride_tricks.as_strided(storage.data[offset:], shape=size, strides=[s * item for s in stride]).copy()

    class Unpickler(pickle.Unpickler):
        def find_class(self, module, name):
            if module == "torch._utils" and name == "_rebuild_tensor_v2":
                return rebuild
            if module == "torch" and name in DTYPES:
                return name
            if module == "collections" and name == "OrderedDict":
                import collections
                return collections.OrderedDict
            raise pickle.UnpicklingError(f"not expected in a weights file: {module}.{name}")

        def persistent_load(self, pid):
            _, kind, key, _, _ = pid
            return Storage(kind, key)

    return Unpickler(z.open(f"{root}/data.pkl")).load()


def main(src, dst):
    digest = hashlib.sha256(open(src, "rb").read()).hexdigest()
    if digest != PTH_SHA256:
        sys.exit(f"{src} isn't the published file (SHA-256 {digest})")
    state = read_pth(src)
    state = state.get("params_ema") or state.get("params") or state
    convs = sorted({int(k.split(".")[1]) for k in state if k.endswith(".bias")})
    nodes, inits = [], []
    x = "input"
    for i, n in enumerate(convs):
        w, b = state[f"body.{n}.weight"].astype(np.float32), state[f"body.{n}.bias"].astype(np.float32)
        inits += [numpy_helper.from_array(w, f"w{n}"), numpy_helper.from_array(b, f"b{n}")]
        nodes.append(helper.make_node("Conv", [x, f"w{n}", f"b{n}"], [f"c{n}"], kernel_shape=[3, 3], pads=[1, 1, 1, 1]))
        x = f"c{n}"
        if i < len(convs) - 1:
            a = state[f"body.{n + 1}.weight"].astype(np.float32).reshape(-1, 1, 1)
            inits.append(numpy_helper.from_array(a, f"a{n + 1}"))
            nodes.append(helper.make_node("PRelu", [x, f"a{n + 1}"], [f"p{n + 1}"]))
            x = f"p{n + 1}"
    nodes.append(helper.make_node("DepthToSpace", [x], ["shuffled"], blocksize=4, mode="CRD"))
    inits.append(numpy_helper.from_array(np.array([1, 1, 4, 4], dtype=np.float32), "scales"))
    nodes.append(helper.make_node("Resize", ["input", "", "scales"], ["near"], mode="nearest", coordinate_transformation_mode="asymmetric", nearest_mode="floor"))
    nodes.append(helper.make_node("Add", ["shuffled", "near"], ["output"]))
    graph = helper.make_graph(
        nodes, "enlarge-x4",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 3, "height", "width"])],
        [helper.make_tensor_value_info("output", TensorProto.FLOAT, [1, 3, "height4", "width4"])],
        inits)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], producer_name="KUDUCUT")
    model.ir_version = 8
    model.doc_string = "Real-ESRGAN realesr-general-x4v3 (BSD 3-clause, Xintao Wang and others), written as ONNX by KUDUCUT's tools/make_enlarger.py"
    onnx.checker.check_model(model)
    onnx.save(model, dst)
    print(f"{len(convs)} convolutions; {dst} written")


if __name__ == "__main__":
    main(*sys.argv[1:3])
