Small, real product-material fixtures stored as Base64 so they can be reviewed through text patches.

- `legacy-word.doc`: MIT `mdgate/converters` commit `1f6d7f8e1b402ce72ba183d5682b4c4ed8348be1`, path `test/fixtures/doc/text.doc`.
- `legacy-excel.xls`: MIT `zanlucathiago/xls-reader` commit `779be65f3bef09544a5e7d07c6424f8e7d30892f`, path `test/fixtures/sample.xls`.
- `modern-word.docx`: LibreOffice `26.2.1.2` conversion of `legacy-word.doc` using `soffice --headless --convert-to docx`.
- `modern-excel.xlsx`: LibreOffice `26.2.1.2` conversion of `legacy-excel.xls` using `soffice --headless --convert-to xlsx`.
- `manual.pdf`: LibreOffice `26.2.1.2` conversion of `modern-word.docx` using `soffice --headless --convert-to pdf`.
- `product.png`: Aivoya base commit `dc838e2567775a265b141aed6118fdc11193abab`, source `apps/web/public/product-gear.png`, resized to `96x96` with FFmpeg `8.0.1` (`-vf scale=96:96`).
- `product.jpg`: same base commit, source `apps/web/public/demo-poster.jpg`, resized to `96x96` with FFmpeg `8.0.1` (`-vf scale=96:96`).
- `product.webp`: deterministic `cwebp 1.6.0` conversion of the resized `product.png`.

Tests decode these files in memory and never execute macros, follow external links, or call a live model.
