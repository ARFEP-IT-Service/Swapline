#!/usr/bin/env node
// Liegt im Paket als server/swapline-server.js: „swapline-server update“ der Node-Versionen 0.3.1 bis 0.4.1 prüft, ob es
// diese Datei gibt, bevor es install.sh ausführt. Ab 0.5.0 ist Swapline Server ein eigenständiges Programm (Rust) –
// install.sh richtet es ein, diese Datei wird nicht installiert.
'use strict';
console.error('Swapline Server ist ab 0.5.0 ein eigenständiges Programm – bitte ./install.sh ausführen.\nSince 0.5.0 Swapline Server is a standalone program – please run ./install.sh.');
process.exit(1);
