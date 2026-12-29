<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="">
</p>

<h1 align="center">Easelyard™ Folio</h1>

<p align="center">An offline Office reader for the browser.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@easelyard/folio"><img src="https://img.shields.io/npm/v/@easelyard/folio?style=flat&amp;logo=npm&amp;logoColor=white&amp;color=E87945" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@easelyard/folio"><img src="https://img.shields.io/npm/dm/@easelyard/folio?style=flat&amp;logo=npm&amp;logoColor=white&amp;color=E9A56A" alt="Monthly downloads"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/node/v/@easelyard/folio?style=flat&amp;logo=nodedotjs&amp;logoColor=white&amp;color=609966" alt="Node.js version"></a>
  <a href="https://github.com/easelyard/folio/blob/main/LICENSE"><img src="https://img.shields.io/github/license/easelyard/folio?style=flat&amp;color=6489B5" alt="Apache-2.0 license"></a>
</p>

<p align="center">
  <a href="https://folio.easelyard.com/en/">Documentation</a> ·
  <a href="https://folio.easelyard.com/zh/">中文</a> ·
  <a href="https://folio.easelyard.com/ja/">日本語</a> ·
  <a href="https://folio.easelyard.com/en/demo/">Demo</a> ·
  <a href="https://www.npmjs.com/package/@easelyard/folio">npm</a> ·
  <a href="https://github.com/easelyard/folio-docs">Docs source</a>
</p>

Read DOCX, XLSX, PPTX and legacy DOC, XLS and PPT files locally.
Files stay on your device.

## Quick start

```sh
npm install @easelyard/folio
```

Give the preview container a height and pass the reader a local `File`.

```js
import { createViewer } from '@easelyard/folio/viewer'

const viewer = createViewer(document.querySelector('#preview'))
await viewer.open({ data: file, filename: file.name })
```

Call `viewer.destroy()` when you're done.

## License

[Apache-2.0](LICENSE) covers Folio’s code.
[Brand assets](https://github.com/easelyard/folio/blob/main/LICENSE-BRAND) and
[Ecma geometry data](https://github.com/easelyard/folio/blob/main/vendor/ecma-376/NOTICE) have separate terms.
The package includes `dist/THIRD-PARTY-NOTICES.txt` for bundled components.
