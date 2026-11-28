export const STYLES = `:root{--bg:#000000;--panel:#0a0a0a;--panel2:#050505;--text:#ffffff;--muted:#d4d4d4;--line:#2e2e2e;--accent:#ffffff;--good:#ffffff;--bad:#a3a3a3;--warn:#ffffff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
a{color:var(--accent);text-decoration:underline;text-underline-offset:3px}a:hover{color:var(--muted)}
header.top{position:relative;border-bottom:1px solid var(--line);background:#000 radial-gradient(circle at 12% 30%,#fff 0 1px,transparent 1.5px),radial-gradient(circle at 32% 68%,#fff 0 1px,transparent 1.5px),radial-gradient(circle at 55% 22%,#fff 0 1px,transparent 1.5px),radial-gradient(circle at 70% 60%,#fff 0 1px,transparent 1.5px),radial-gradient(circle at 88% 30%,#fff 0 1px,transparent 1.5px);background-size:340px 120px,420px 140px,300px 110px,460px 150px,380px 130px}
header.top .in,main,footer .in{max-width:1024px;margin:0 auto;padding:16px 20px}
.brand{display:flex;align-items:center;gap:12px;font-weight:700;font-size:18px}.brand span{color:var(--muted);font-weight:400}
.moon{width:30px;height:30px;flex:0 0 30px;border-radius:50%;background:#fff;box-shadow:0 0 0 5px rgba(255,255,255,.08),0 0 24px rgba(255,255,255,.45);position:relative}
.moon::after{content:"";position:absolute;left:7px;top:6px;width:6px;height:6px;border-radius:50%;background:#d4d4d4}
nav{display:flex;gap:16px;margin-top:10px;flex-wrap:wrap}nav a{color:var(--muted);text-decoration:none}nav a:hover{color:var(--text);text-decoration:underline}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:22px 0 8px}.muted{color:var(--muted)}.small{font-size:13px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:14px 16px;margin:12px 0}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:6px;overflow:hidden}
th,td{padding:9px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-size:13px;background:var(--panel2)}tr:last-child td{border-bottom:none}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.pos{color:var(--good)}.neg{color:var(--bad)}
.bar{height:8px;background:var(--line);border-radius:4px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}
.kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.kv .card{margin:0}.kv b{display:block;font-size:18px}
.error{border-color:var(--text)}footer{color:var(--muted);font-size:13px;border-top:1px solid var(--line);margin-top:28px}
pre.thesis{white-space:pre-wrap;font:inherit;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:14px 16px}
button,input,textarea{font:inherit;background:#000;color:var(--text);border:1px solid var(--muted);border-radius:4px;padding:6px 10px}
button{background:#fff;color:#000;border-color:#fff;cursor:pointer}textarea{max-width:100%}
svg text{fill:var(--muted)}
`
