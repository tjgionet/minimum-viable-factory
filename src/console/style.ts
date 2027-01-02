// J-229: the console's one stylesheet. A colour always says the same thing, and words always say it too: amber needs you,
// red is stopped, blue is being built or is the button to press, green is done, grey can wait. Violet and dashed is a model's
// words; a solid square mark is what code checked. Tests: tests/J-229.
import { createHash } from "node:crypto";

export const STYLE = `
:root{color-scheme:light dark;--bg:light-dark(#fff,#15171a);--ink:light-dark(#16181d,#eceef1);--soft:light-dark(#5a606b,#a5abb5);--line:light-dark(#d9dce1,#343840);--quiet:light-dark(#f3f4f6,#1f2227);
--need:light-dark(#ffc933,#f0b400);--need-ink:#241a00;--need-soft:light-dark(#fff4cf,#352b0c);--stop:light-dark(#c4281c,#ff8478);--stop-soft:light-dark(#fde9e7,#3b1c19);
--go:light-dark(#1553d6,#8fb4ff);--go-band:light-dark(#1553d6,#173f94);--go-soft:light-dark(#e6eefe,#1a2846);--done:light-dark(#11703c,#70d79c);--done-band:light-dark(#11703c,#14552f);--done-soft:light-dark(#e2f5e9,#15301f);--ai:light-dark(#7a2fb5,#d3a4ff);--ai-soft:light-dark(#f7effc,#2a1d38)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
a{color:var(--go)}
:focus-visible{outline:3px solid var(--go);outline-offset:2px}
[hidden]{display:none!important}
.top,main>*{padding-inline:max(16px,calc(50vw - 520px))}
.top{display:flex;flex-wrap:wrap;align-items:center;gap:8px 24px;padding-block:10px;border-bottom:1px solid var(--line)}
.top h1{font-size:16px;margin:0}
#views{display:flex;gap:4px}
#views a{padding:10px 14px;border-radius:8px;color:var(--ink);text-decoration:none;font-weight:600}
#views a:hover{background:var(--quiet)}
#views a[aria-current]{background:var(--ink);color:var(--bg)}
#views [data-waiting]:not([data-waiting="0"]){background:var(--need);color:var(--need-ink);border-radius:99px;padding:1px 8px}
.pick{display:flex;align-items:center;gap:10px;margin:0 0 0 auto}
.pick label{font-weight:400;color:var(--soft)}
#now{padding-block:28px;background:var(--quiet)}
#now[data-tone=need]{background:var(--need);color:var(--need-ink)}
#now[data-tone=go]{background:var(--go-band);color:#fff}
#now[data-tone=done]{background:var(--done-band);color:#fff}
#now h2{font-size:clamp(26px,4.5vw,38px);line-height:1.1;margin:0 0 8px}
#now p{margin:0;max-width:62ch;font-size:17px}
#now progress{margin-top:18px;height:12px;--bar:#fff;--rest:rgb(255 255 255/.3)}
#now[data-tone=need] progress{--bar:var(--need-ink);--rest:rgb(0 0 0/.18)}
#now .do{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
#now .do a{display:inline-flex;align-items:center;min-height:46px;padding:0 20px;border-radius:8px;background:#fff;color:#16181d;font-weight:700;text-decoration:none}
#now .do a+a{background:none;color:inherit;box-shadow:inset 0 0 0 2px currentColor}
main>section:not(#now),main>.part{padding-block:28px 4px}#status+.part{padding-block:0}
main{padding-bottom:64px}
h2{font-size:23px;line-height:1.2;margin:0 0 12px}
h3{font-size:18px;line-height:1.3;margin:0 0 6px}
h4{font-size:16px;margin:18px 0 6px}
.why{color:var(--soft);margin:-6px 0 14px;max-width:70ch}
article{border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:0 0 14px}
article>p{margin:6px 0;max-width:70ch}
ul,ol{padding-left:20px;margin:8px 0}li{margin:4px 0}
small{color:var(--soft);font-size:14px}
#later article{padding:4px 20px}#later article summary{color:var(--ink)}#later article[data-kind]>details[open]{padding-bottom:14px}
#runs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:0 14px}#runs>h2,#runs>.why{grid-column:1/-1}
.is{display:inline-block;border-radius:99px;padding:2px 11px;font-size:14px;font-weight:700;background:var(--quiet);color:var(--soft)}
.is[data-tone=need]{background:var(--need);color:var(--need-ink)}
.is[data-tone=stop]{background:var(--stop);color:var(--bg)}
.is[data-tone=go]{background:var(--go-soft);color:var(--go)}
.is[data-tone=done]{background:var(--done-soft);color:var(--done)}
.by{display:inline-block;font-size:14px;font-weight:600;padding:1px 9px;white-space:nowrap}
.by[data-by=ai]{border:1.5px dashed var(--ai);border-radius:99px;color:var(--ai);background:var(--ai-soft)}
.by[data-by=code]{border:1.5px solid var(--ink);border-radius:3px;color:var(--ink)}
.by[data-by=you]{border:1.5px solid var(--go-band);border-radius:8px;background:var(--go-band);color:#fff}
main>.legend{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding-block:12px;border-bottom:1px solid var(--line)}
article>.is,article>.by{margin:0 6px 10px 0}
li[data-by=ai],p[data-by=ai],#log .agent,#draft pre{border:1.5px dashed var(--ai);border-radius:12px;background:var(--ai-soft)}
li[data-by=ai],p[data-by=ai]{padding:10px 14px;margin:8px 0;max-width:75ch}li[data-by=ai]{list-style:none;margin-left:-20px}
li[data-by=ai]>.by,p[data-by=ai]>.by{margin-right:8px}
#log .agent::before{content:"AI wrote this";display:block;font-size:14px;font-weight:600;color:var(--ai)}
.ticks{list-style:none;padding:0}.ticks li{padding-left:28px;position:relative}.ticks li::before{content:"";position:absolute;left:4px;top:.32em;width:6px;height:11px;border:solid var(--done);border-width:0 3px 3px 0;rotate:42deg}
form[data-together]{border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:0 0 14px}form[data-together]>.is{margin-bottom:8px}
#mailbox:has(>h2+p:last-child){display:none}
article[data-kind=job],article[data-kind=replacement],form[data-together]:not([data-tip]){background:var(--need-soft);border-color:var(--need)}
article[data-kind=mandate],article[data-kind=budget],article[data-kind=stalled]{background:var(--stop-soft);border-color:var(--stop)}
label{font-weight:600}
input,textarea,select{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--soft);border-radius:8px;padding:10px 12px;min-height:44px;max-width:100%}
article label,[data-together] label,#new p label,#chat label{display:block;margin:10px 0}
article label input,[data-together] label textarea,#chat textarea{display:block;width:100%;margin-top:4px;font-weight:400}
article label input[type=date],article label input[type=number]{width:200px}
#conversation{width:min(100%,340px)}
#new input,#new select{display:block;width:min(100%,420px)}
button,.answer>summary,a.run,#status>a.run,.run a{font:inherit;font-weight:700;min-height:44px;padding:9px 18px;border-radius:8px;border:2px solid var(--go);background:var(--bg);color:var(--go);cursor:pointer}
button[type=submit],[data-change] button,#approve,#create{background:var(--go-band);border-color:var(--go-band);color:#fff}
button:disabled{opacity:.5;cursor:default}
.answers{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.answer>summary{list-style:none;display:inline-block}
.answer>summary::-webkit-details-marker{display:none}
.answer[open]{flex-basis:100%}
.answer[open]>summary{background:var(--go-soft)}
details:not(.answer)>summary{cursor:pointer;font-weight:600;padding:10px 0;color:var(--go)}
[data-change],#change,#draft{border-left:4px solid var(--go);padding-left:16px;margin-top:16px}
#draft{border:2px solid var(--go);border-radius:12px;padding:18px 20px!important;margin:20px max(16px,calc(50vw - 520px))}
pre{overflow:auto;max-height:420px;background:var(--quiet);border-radius:8px;padding:14px;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap}
#chat{padding-block:0 12px}#chat button{margin-top:4px}
#log{padding-block:0!important}
#log p{white-space:pre-wrap;border-radius:12px;padding:12px 16px;margin:10px 0;max-width:75ch}
#log .you{background:var(--go-soft);margin-left:auto;width:fit-content}
.wide{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;vertical-align:top;padding:10px 12px 10px 0;border-bottom:1px solid var(--line)}
thead th{color:var(--soft);font-weight:600;font-size:14px}
progress{appearance:none;display:block;width:100%;height:8px;border:0;border-radius:99px;overflow:hidden;background:var(--rest,var(--line));--fill:var(--bar,var(--go))}
progress::-webkit-progress-bar{background:var(--rest,var(--line))}
progress::-webkit-progress-value{background:var(--fill)}
progress::-moz-progress-bar{background:var(--fill)}
tr[data-tone=need] progress{--fill:var(--need)}tr[data-tone=stop] progress{--fill:var(--stop)}
[data-said]:empty,#started:empty{display:none}
[data-said],#started,#result{font-weight:600}
.door{display:grid;place-content:center;min-height:100vh;text-align:center;padding:16px}
.door a{display:inline-block;padding:13px 24px;border-radius:8px;background:var(--go-band);color:#fff;font-weight:700;text-decoration:none}
@media(max-width:640px){.pick{margin:0;flex-wrap:wrap}#views{flex-wrap:wrap}#views a{padding:9px 10px;font-size:15px;white-space:nowrap}table{font-size:14px}}
`;

/** Its address changes when it does, so a browser may keep it. */
export const STYLE_PATH = `/console.css?v=${createHash("sha256").update(STYLE).digest("hex").slice(0, 12)}`;
