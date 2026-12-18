// TEAM test server: DB copy, real loader (all modules), port 3978. node server.js [db] [port]
const ROOT = process.env.ALPARTA_ROOT || require("path").join(__dirname, "../../.."); process.chdir(ROOT);
const express = require(ROOT + "/node_modules/express"), cookieParser = require(ROOT + "/node_modules/cookie-parser");
const Database = require(ROOT + "/node_modules/better-sqlite3");
const db = new Database(process.argv[2] || "/tmp/team-test.db", { timeout: 20000 });
const app = express(); app.use(cookieParser()); app.use(express.urlencoded({ extended: false }));
app.use((req, res, next) => { if (req.query.__admin || req.cookies.__admin) { req.user = { id: 1, email: "owner@example.com", admin: 1 }; } next(); });
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
const PUB = ROOT + "/public"; ["mark.png", "word-sm.png", "apple-touch-icon.png", "icon-512.png"].forEach(f => app.get("/" + f, (q, r) => r.sendFile(PUB + "/" + f)));
const port = +process.argv[3] || 3978;
global.STO = require(ROOT + "/sto/loader")(app, { db, layout: (t, b) => "<h1>" + esc(t) + "</h1>" + b, esc, isAdmin: u => !!(u && u.admin), tgNotify: () => {}, SECRET: "testsecret", BASE_URL: "http://127.0.0.1:" + port, notFound: () => "404" });
if (process.env.WITH_WO) { const wo = require(ROOT + "/sto/wo"); wo.mount(app, STO); STO.api.wo = wo.api; try { Promise.resolve(wo.api.seedDemo(1, {})).then(r => console.log("wo seed", JSON.stringify(r).slice(0,150))).catch(e => console.log("wo seed err", e.message)); } catch (e) { console.log("wo seed err", e.message); } }
app.listen(port, "127.0.0.1", () => console.log("team test on", port));
