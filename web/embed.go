package web

import "embed"

// Assets embeds the compiled web dashboard files into the agy-pulse binary.
//
//go:embed index.html styles.css app.js audio.js llm-styles.js llm-morph.js
var Assets embed.FS
