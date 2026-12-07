# Listing screenshot and demo GIF

`screenshot.png` is the real panel running against a mock session ("Paper Lanterns", lyrics
written for the demo, so the image carries no one else's song). To make it again, with
`npx ua-builder serve` (or any static server) on port 8852:

```sh
npx ua-builder probe http://localhost:8852/ --mock tests/demo/demo-fixture.js \
  --chrome tests/demo/chrome-wide.sh --timeout 90000 \
  --wait "$(cat tests/demo/demo-scene.js)" --expr "window.__res" --screenshot screenshot.png
```

`chrome-wide.sh` opens Chrome at 1280 px wide and 2x scale; the probe has no size option.

## Demo GIF

`record-gif.mjs` loads the page from disk on the same mock, drives it with real mouse input in
headless Chrome (a drawn cursor stands in for the pointer) and writes one PNG per frame and an
ffmpeg concat list. Then:

```sh
node tests/demo/record-gif.mjs /tmp/ul-frames
ffmpeg -y -f concat -i /tmp/ul-frames/frames.txt -vf "scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" -fps_mode vfr docs/underline-demo.gif
```
