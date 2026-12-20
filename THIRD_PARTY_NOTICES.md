# Third-party notices

This project is Apache-2.0. The following third-party assets are included in the
single-file mountain build; each entry records source, license and the local
license text. No GPL/AGPL/CC-BY-SA assets are used.

## Ma Shan Zheng (马善政毛笔楷书)

- Upstream: https://fonts.google.com/specimen/Ma+Shan+Zheng
- Project: https://github.com/googlefonts/mashanzheng
- Copyright: Copyright 2018 The MaShanZheng Project Authors
- License: SIL Open Font License 1.1 (OFL-1.1)
- Local asset: `src/mountain/fonts/MaShanZheng-subset.woff2`
- Local license text: `src/mountain/fonts/OFL.txt`
- Subset: heading/plaque glyphs only (32 CJK characters), generated with
  `fontTools.subset`; the subset remains under OFL-1.1. The font is embedded in
  the single-file artifact as a base64 `@font-face`; the artifact also carries a
  license comment.
