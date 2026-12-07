# Listing screenshot

`screenshot.png` is the real panel running against a mock session ("Paper Lanterns", lyrics
written for the demo, so the image carries no one else's song). To make it again, with
`npx ua-builder serve` (or any static server) on port 8852:

```sh
npx ua-builder probe http://localhost:8852/ --mock tests/demo/demo-fixture.js \
  --chrome tests/demo/chrome-wide.sh --timeout 90000 \
  --wait "$(cat tests/demo/demo-scene.js)" --expr "window.__res" --screenshot screenshot.png
```

`chrome-wide.sh` opens Chrome at 1280 px wide and 2x scale; the probe has no size option.
