# KUDUCUT

Take the background out of your photos, or make small photos bigger and sharper, in your web browser. Free, and your
photos never leave your device.

**[▶ Open KUDUCUT](https://azeembukhariprivate.github.io/kuducut/)**: nothing to download or install, on a computer
or a phone.

![KUDUCUT showing a photo before and after its background was changed](docs/screenshot-1.png)

## What it does

- **Remove the background:** the person or thing in front stays; the rest goes. Soften or sharpen the edges.
- **Put it on something else:** see-through, white, any colour, a blurred copy of the photo, or another picture.
- **Touch up:** brush back what was taken by mistake, or brush away what was left. Undo touch-ups any time.
- **Make it bigger:** two or four times as big, with sharper detail than plain stretching. With or without taking the
  background away.
- **Before and after:** slide across the photo to compare.
- **Many photos at once:** use the same settings for all, and save them all.

Saving makes a new picture in your downloads, such as “beach (cut out).png” (PNG when it's see-through, so the
background stays clear) or “beach (cut out, 2x).jpg”. The photo you opened is never changed.

## Private by design

Everything happens in your browser. Your photos are never sent anywhere, and the page loads nothing from other sites.
The first time, KUDUCUT fetches its two helpers from its own site (about 50 MB together); after that they're kept by
your browser, and KUDUCUT works without the internet.

To keep it like an app: in Chrome or Edge, click **Install** in the address bar; on a phone, **Add to Home screen**.

## Good to know

- It works best when there's a clear subject in front: a person, a pet, a product. Busy scenes may need a few touches
  with the brush.
- It uses your graphics card when the browser allows it, and is much faster then. Without it, making a photo four
  times as big can take a minute or two.
- Very big results are limited to 24 million pixels, so a big photo can be made 2 times as big but not 4.

## Build it yourself

KUDUCUT is plain JavaScript with no build step. With [Node.js](https://nodejs.org) 22:

```
node tools/get_parts.mjs   # fetches ONNX Runtime Web and the background model (checked against their checksums)
npm test                   # the parts that need no browser
npm run serve              # http://localhost:8080/
npm install --no-save playwright && npx playwright install chromium
npm run test:browser       # the real app in Chromium; screenshots in screenshots/
```

The enlarging model, `models/enlarge-x4.onnx`, is made from Real-ESRGAN's published file by
`tools/make_enlarger.py` (needs numpy and onnx; the first lines say how).

Thank you to [U²-Net](https://github.com/xuebinqin/U-2-Net) (Apache License 2.0) and the
[rembg](https://github.com/danielgatis/rembg) project for the background model,
[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD 3-Clause) for the enlarging model, and
[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT) for running them; see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

Part of the [KUDU family](https://azeembukhariprivate.github.io/kudu/) of free, open-source apps by Azeem Bukhari.
Made by Azeem, with Claude and ♥. MIT licence. The names and logos aren't part of the licence: a changed copy needs a name and logo of its own. See [TRADEMARKS.md](TRADEMARKS.md).
