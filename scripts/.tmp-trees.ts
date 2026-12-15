/* TEMP probe DELETE AFTER. Method: page.accessibility try, else CDP AX + DOM string-evaluates. */
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { mockApi } from "../tests/e2e/fixtures.js";
const PORT = 4273; const BASE = "http://127.0.0.1:" + PORT;
const env: Record<string,string> = { ...process.env, HERMES365_HOST:"127.0.0.1", HERMES365_PORT:String(PORT), HERMES365_LOCAL_DIAG_PORT:"4274", HERMES365_DB_PATH:join(tmpdir(),"hermes365-trees-"+process.pid+".db"), HERMES365_PUBLIC_BASE_URL:"https://trees.example.ts.net", HERMES_HOME:join(tmpdir(),"hermes365-trees-home"), HERMES_GATEWAY_URL:"http://127.0.0.1:9", HERMES_API_SERVER_KEY:"e2e-key-at-least-16-chars", ENTRA_TENANT_ID:"11111111-1111-1111-1111-111111111111", ENTRA_CLIENT_ID:"22222222-2222-2222-2222-222222222222", ALLOWED_TENANT_ID:"11111111-1111-1111-1111-111111111111", ALLOWED_USER_OIDS:"33333333-3333-3333-3333-333333333333", BOT_APP_ID:"22222222-2222-2222-2222-222222222222", BOT_APP_PASSWORD:"e2e-bot-password", BOT_TENANT_ID:"11111111-1111-1111-1111-111111111111", TUNNEL_PROVIDER:"none", HERMES365_LOG_LEVEL:"error" };
async function waitHealth(s:ChildProcess){ for(let i=0;i<60;i++){ if(s.exitCode!==null) throw new Error("exit "+s.exitCode); try{ const r=await fetch(BASE+"/healthz"); if(r.ok) return; }catch{} await new Promise(r=>setTimeout(r,500)); } throw new Error("no health"); }

const DOM_SRC = `() => {
  const norm = (s) => (s ?? "").replace(/\\s+/g, " ").trim();
  const vis = (el) => { const r = el.getClientRects(); if (!r || r.length === 0) return false; const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden"; };
  const inAH = (el) => !!el.closest('[aria-hidden="true"]');
  const accName = (el) => { const al = el.getAttribute("aria-label"); if (al) return norm(al); const lb = el.getAttribute("aria-labelledby"); if (lb) { const t = lb.split(/\\s+/).map((id) => norm(document.getElementById(id)?.textContent)).join(" "); if (norm(t)) return norm(t); } if (el.tagName === "INPUT" && el.type === "submit") return norm(el.value); return norm(el.textContent); };
  const implicit = (el) => { const t = el.tagName.toLowerCase(); if (t === "a") return el.hasAttribute("href") ? "link" : "generic"; if (tnavfix(t)) return t; return "generic"; };
  const tnavfix = (t) => false;
  const imp = (el) => { const t = el.tagName.toLowerCase(); if (t === "a") return el.hasAttribute("href") ? "link" : "generic"; if (t === "button") return "button"; if (t === "nav") return "navigation"; if (t === "main") return "main"; if (t === "header") return "banner"; if (t === "footer") return "contentinfo"; if (t === "aside") return "complementary"; if (t === "input") return el.type === "search" ? "searchbox" : el.type === "checkbox" ? "checkbox" : "textbox"; if (t === "select") return "combobox"; if (t === "textarea") return "textbox"; if (t === "ul" || t === "ol") return "list"; if (t === "li") return "listitem"; if (/^h[1-6]$/.test(t)) return "heading"; return "generic"; };
  const roleOf = (el) => el.getAttribute("role") || imp(el);
  const landmarks = Array.from(document.querySelectorAll('nav,main,header,footer,aside,form,[role="banner"],[role="navigation"],[role="main"],[role="complementary"],[role="contentinfo"],[role="search"],[role="region"]')).map((el) => ({ tag: el.tagName.toLowerCase(), role: roleOf(el), roleAttr: el.getAttribute("role"), ariaLabel: el.getAttribute("aria-label"), labelledby: el.getAttribute("aria-labelledby"), visible: vis(el), ariaHidden: inAH(el), text: norm(el.textContent).slice(0, 90) }));
  const headings = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).filter((el) => vis(el)).map((el) => ({ tag: el.tagName.toLowerCase(), text: norm(el.textContent).slice(0, 120), ariaHidden: inAH(el) }));
  const skipLinks = Array.from(document.querySelectorAll("a[href]")).filter((a) => /skip/i.test(a.textContent ?? "")).map((a) => { const href = a.getAttribute("href") ?? ""; const target = href.startsWith("#") ? document.querySelector(href) : null; return { text: norm(a.textContent), href: href, targetTag: target ? target.tagName.toLowerCase() : null, targetId: target ? target.id || null : null, targetTabindex: target ? target.getAttribute("tabindex") : null }; });
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],dialog,[aria-modal="true"]')).map((el) => ({ tag: el.tagName.toLowerCase(), role: roleOf(el), ariaLabel: el.getAttribute("aria-label"), labelledby: el.getAttribute("aria-labelledby"), labelledbyText: (el.getAttribute("aria-labelledby") ?? "").split(/\\s+/).filter(Boolean).map((id) => norm(document.getElementById(id)?.textContent)).join(" | "), visible: vis(el), text: norm(el.textContent).slice(0, 120) }));
  const sel = 'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="combobox"],[role="checkbox"],[role="radio"],[role="tab"],[role="switch"],[role="option"],[role="listbox"],[contenteditable="true"]';
  const interactiveAll = Array.from(document.querySelectorAll(sel));
  const interactive = interactiveAll.filter((el) => vis(el)).map((el) => ({ tag: el.tagName.toLowerCase(), type: el.type ?? null, role: roleOf(el), name: accName(el).slice(0, 140), ariaLabel: el.getAttribute("aria-label"), placeholder: el.getAttribute("placeholder"), id: el.id || null, tabIndex: el.tabIndex, disabled: el.disabled ?? null, expanded: el.getAttribute("aria-expanded"), selected: el.getAttribute("aria-selected"), activedescendant: el.getAttribute("aria-activedescendant"), controls: el.getAttribute("aria-controls"), ariaHidden: inAH(el) }));
  const unnamed = interactive.filter((i) => !i.name).map((i) => ({ tag: i.tag, role: i.role, ariaLabel: i.ariaLabel, placeholder: i.placeholder, id: i.id, ariaHidden: i.ariaHidden }));
  const counts = new Map(); for (const i of interactive) { if (i.name && (i.role === "button" || i.role === "link")) counts.set(i.name, (counts.get(i.name) ?? 0) + 1); }
  const duplicates = Array.from(counts.entries()).filter((e) => e[1] > 1).map((e) => ({ name: e[0], count: e[1] }));
  const ahf = []; document.querySelectorAll('[aria-hidden="true"]').forEach((el) => { const foci = el.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])'); const selfFocus = /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName); if (foci.length || selfFocus) { ahf.push({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), label: el.getAttribute("aria-label"), focusableDescendants: foci.length, rects: el.getClientRects().length, sample: Array.from(foci).slice(0, 3).map((f) => f.tagName.toLowerCase() + ':"' + norm(f.textContent).slice(0, 50) + '" tab=' + f.tabIndex) }); } });
  const lists = Array.from(document.querySelectorAll("ul,ol,[role='list']")).map((el) => ({ tag: el.tagName.toLowerCase(), role: roleOf(el), label: el.getAttribute("aria-label"), visible: vis(el), items: el.querySelectorAll(":scope > li, :scope > [role='listitem']").length }));
  const sections = Array.from(document.querySelectorAll("section")).map((el) => ({ label: el.getAttribute("aria-label") || el.getAttribute("aria-labelledby"), heading: norm(el.querySelector("h1,h2,h3,h4")?.textContent).slice(0, 80), visible: vis(el) }));
  const ae = document.activeElement;
  const m = document.querySelector("main");
  const cb = document.querySelector('[role="combobox"]'); const lb = document.getElementById("hermes365-palette-listbox");
  const opts = Array.from(document.querySelectorAll('[role="option"]')).map((o) => ({ id: o.id, text: norm(o.textContent).slice(0, 90), selected: o.getAttribute("aria-selected"), tabIndex: o.tabIndex, tag: o.tagName.toLowerCase(), visible: vis(o) }));
  const ad = cb ? cb.getAttribute("aria-activedescendant") : null; const adEl = ad ? document.getElementById(ad) : null;
  return { url: location.href, title: document.title, landmarks: landmarks, headings: headings, skipLinks: skipLinks, dialogs: dialogs, interactiveCount: interactive.length, unnamed: unnamed, unnamedCount: unnamed.length, duplicates: duplicates, ariaHiddenFocusable: ahf, lists: lists, sections: sections, activeElement: ae ? { tag: ae.tagName.toLowerCase(), role: ae.getAttribute("role") || imp(ae), ariaLabel: ae.getAttribute("aria-label"), id: ae.id || null, text: norm(ae.textContent).slice(0, 100), placeholder: ae.getAttribute("placeholder") } : null, main: m ? { id: m.id || null, tabindex: m.getAttribute("tabindex"), ariaLabel: m.getAttribute("aria-label"), labelledby: m.getAttribute("aria-labelledby") } : null, palette: { combobox: cb ? { tag: cb.tagName.toLowerCase(), role: cb.getAttribute("role"), ariaLabel: cb.getAttribute("aria-label"), expanded: cb.getAttribute("aria-expanded"), controls: cb.getAttribute("aria-controls"), activedescendant: ad, adTargetExists: !!adEl, adTargetText: adEl ? norm(adEl.textContent).slice(0, 90) : null, adTargetRole: adEl ? adEl.getAttribute("role") : null, visible: vis(cb), id: cb.id || null } : null, listbox: lb ? { id: lb.id, label: lb.getAttribute("aria-label"), visible: vis(lb) } : null, options: opts.slice(0, 30), optionsTotal: opts.length, optionsTabbable: opts.filter((o) => o.tabIndex >= 0).length }, buttonsSample: interactive.filter((i) => i.tag === "button").slice(0, 60).map((i) => ({ name: i.name, ariaLabel: i.ariaLabel, expanded: i.expanded })) };
}`;

async function ev(page:Page,src:string):Promise<any>{ return page.evaluate("("+src+")()"); }
async function domSummary(page: Page): Promise<any> { return ev(page, DOM_SRC); }
async function cdpAX(page: Page): Promise<any> {
  try {
    const cdp: any = await page.context().newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const res: any = await cdp.send("Accessibility.getFullAXTree");
    try { await cdp.detach(); } catch {}
    const nodes = res.nodes ?? [];
    const keep = new Set(["navigation","main","banner","contentinfo","complementary","search","region","dialog","heading","button","link","combobox","listbox","option","textbox","checkbox","tab","switch","list","listitem","form"]);
    const mapped = nodes.map((n:any)=>({ role:n.role?.value ?? "?", name:n.name?.value ?? "", ignored:!!n.ignored, props:(n.properties??[]).filter((p:any)=>["level","selected","expanded","focused","disabled"].includes(p.name)).map((p:any)=>p.name+"="+(p.value?.value ?? p.value)) })).filter((n:any)=>!n.ignored && (keep.has(n.role) || n.name));
    return { totalNodes:nodes.length, interesting:mapped.length, landmarks:mapped.filter((n:any)=>["navigation","main","banner","contentinfo","complementary","search","region"].includes(n.role)), headings:mapped.filter((n:any)=>n.role==="heading"), dialogs:mapped.filter((n:any)=>n.role==="dialog"), comboboxes:mapped.filter((n:any)=>n.role==="combobox"||n.role==="listbox"), options:mapped.filter((n:any)=>n.role==="option"), unnamedInteractiveAx:mapped.filter((n:any)=>["button","link","combobox","textbox","checkbox","tab","switch"].includes(n.role) && !n.name) };
  } catch(e:any){ return { error:String(e?.message ?? e) }; }
}
async function surface(page:Page,label:string){
  console.log("\n===== "+label+" =====");
  let note="n/a"; try{ const ax:any=(page as any).accessibility; if(!ax||typeof ax.snapshot!=="function") note="page.accessibility.snapshot UNAVAILABLE (accessibility="+typeof ax+") -> DOM+CDP fallback"; else { const s=await ax.snapshot(); note="snapshot OK "+JSON.stringify(s).length+"chars"; } }catch(e:any){ note="snapshot THREW "+(e?.message??e)+" -> fallback"; }
  console.log("AX-API: "+note);
  const dom:any=await domSummary(page);
  console.log("URL "+dom.url+" title="+JSON.stringify(dom.title));
  console.log("LANDMARKS "+JSON.stringify(dom.landmarks));
  console.log("HEADINGS "+JSON.stringify(dom.headings));
  console.log("SKIP "+JSON.stringify(dom.skipLinks)+" MAIN "+JSON.stringify(dom.main));
  console.log("DIALOGS "+JSON.stringify(dom.dialogs));
  console.log("ACTIVE "+JSON.stringify(dom.activeElement));
  console.log("INTERACTIVE count="+dom.interactiveCount+" unnamed="+dom.unnamedCount+" "+JSON.stringify(dom.unnamed));
  console.log("DUPLICATES "+JSON.stringify(dom.duplicates));
  console.log("ARIA-HIDDEN-FOCUSABLE "+JSON.stringify(dom.ariaHiddenFocusable));
  console.log("LISTS "+JSON.stringify(dom.lists)+" SECTIONS "+JSON.stringify(dom.sections));
  const ax:any=await cdpAX(page);
  console.log("CDPAX total="+ax.totalNodes+" interesting="+ax.interesting+" landmarks="+JSON.stringify(ax.landmarks)+" headings="+JSON.stringify(ax.headings)+" dialogs="+JSON.stringify(ax.dialogs)+" combobox/listbox="+JSON.stringify(ax.comboboxes)+" options="+JSON.stringify((ax.options??[]).slice(0,20))+" unnamedAx="+JSON.stringify(ax.unnamedInteractiveAx)+" "+(ax.error??""));
  return dom;
}
const server=spawn("node",["services/integration/dist/index.js"],{env,stdio:"pipe"});
server.stderr?.on("data",(d:Buffer)=>process.stderr.write("[server] "+d));
let browser:any;
try{
  await waitHealth(server); console.log("server healthy");
  browser=await chromium.launch();
  const ctx=await browser.newContext({viewport:{width:1280,height:900},colorScheme:"light",reducedMotion:"reduce"});
  const page=await ctx.newPage(); page.on("pageerror",(e)=>console.log("[pageerror] "+e.message));
  await mockApi(page);
  await page.goto(BASE+"/app/#home");
  await page.getByText("What should your agents work on?").first().waitFor({state:"visible",timeout:15000}).catch(()=>undefined);
  await page.waitForTimeout(800);
  const home=await surface(page,"4 HOME single-column (+palette closed baseline)");
  console.log("HOME-PALETTE-CLOSED "+JSON.stringify(home.palette));
  const homeButtons:any=await ev(page,`() => Array.from(document.querySelectorAll("button")).map((b) => ({ tag: b.tagName, type: b.type, text: (b.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 90), ariaLabel: b.getAttribute("aria-label"), roleAttr: b.getAttribute("role") })).filter((b) => /Push release tag|Fixture Project|Open queue|All projects/.test(b.text))` as any);
  console.log("HOME-CLICKABLE-ROWS "+JSON.stringify(homeButtons));
  const homeLists:any=await ev(page,`() => ({ ul: document.querySelectorAll("ul").length, ol: document.querySelectorAll("ol").length, li: document.querySelectorAll("li").length, roleList: document.querySelectorAll("[role='list']").length, roleListitem: document.querySelectorAll("[role='listitem']").length })` as any);
  console.log("HOME-LIST-ELEMENTS "+JSON.stringify(homeLists));
  await page.goto(BASE+"/app/#agents");
  await page.getByText("Documentation Writer").first().waitFor({state:"visible",timeout:15000}).catch(()=>undefined);
  await page.waitForTimeout(600);
  const modelBtns:any=await ev(page,`() => Array.from(document.querySelectorAll("button")).filter((b) => (b.textContent ?? "").trim() === "Model" || /model/i.test(b.getAttribute("aria-label") ?? "")).map((b) => ({ text: (b.textContent ?? "").replace(/\\s+/g, " ").trim(), ariaLabel: b.getAttribute("aria-label"), tag: b.tagName }))` as any);
  console.log("AGENTS-MODEL-BUTTONS count="+modelBtns.length+" "+JSON.stringify(modelBtns));
  const agentsDom:any=await domSummary(page);
  console.log("AGENTS unnamed="+agentsDom.unnamedCount+" "+JSON.stringify(agentsDom.unnamed)+" duplicates="+JSON.stringify(agentsDom.duplicates)+" headings="+JSON.stringify(agentsDom.headings));
  // PALETTE
  await page.goto(BASE+"/app/#home");
  await page.getByText("What should your agents work on?").first().waitFor({state:"visible",timeout:15000}).catch(()=>undefined);
  await page.waitForTimeout(400);
  await page.keyboard.press("Meta+K"); await page.waitForTimeout(900);
  let palDom:any=await domSummary(page);
  console.log("\n===== 3 PALETTE OPEN (Meta+K) =====");
  console.log("PALETTE "+JSON.stringify(palDom.palette));
  console.log("PALETTE-DIALOGS "+JSON.stringify(palDom.dialogs)+" ACTIVE "+JSON.stringify(palDom.activeElement));
  console.log("PALETTE unnamed="+palDom.unnamedCount+" "+JSON.stringify(palDom.unnamed)+" ariaHiddenFocusable="+JSON.stringify(palDom.ariaHiddenFocusable));
  const palAx:any=await cdpAX(page);
  console.log("PALETTE-CDPAX dialogs="+JSON.stringify(palAx.dialogs)+" combobox/listbox="+JSON.stringify(palAx.comboboxes)+" options(n="+(palAx.options?.length)+")="+JSON.stringify((palAx.options??[]).slice(0,15))+" unnamedAx="+JSON.stringify(palAx.unnamedInteractiveAx));
  await page.keyboard.press("ArrowDown"); await page.waitForTimeout(300);
  palDom=await domSummary(page);
  console.log("PALETTE-AFTER-ARROWDOWN "+JSON.stringify(palDom.palette?.combobox)+" selected="+JSON.stringify((palDom.palette?.options??[]).filter((o:any)=>o.selected==="true")));
  await page.keyboard.press("Escape"); await page.waitForTimeout(900);
  palDom=await domSummary(page);
  console.log("PALETTE-AFTER-ESC "+JSON.stringify(palDom.palette));
  console.log("PALETTE-CLOSED dialogs="+JSON.stringify(palDom.dialogs)+" unnamed="+palDom.unnamedCount+" ariaHiddenFocusable="+JSON.stringify(palDom.ariaHiddenFocusable)+" ACTIVE="+JSON.stringify(palDom.activeElement));
  const palAxClosed:any=await cdpAX(page);
  console.log("PALETTE-CLOSED-CDPAX dialogs="+JSON.stringify(palAxClosed.dialogs)+" combobox/listbox="+JSON.stringify(palAxClosed.comboboxes)+" options(n="+(palAxClosed.options?.length)+")="+JSON.stringify(palAxClosed.options??[]));
  // TAB MODE
  const page2=await ctx.newPage(); await mockApi(page2);
  await page2.goto(BASE+"/app/approvals");
  await page2.getByText("Push release tag").first().waitFor({state:"visible",timeout:15000}).catch(()=>undefined);
  await page2.waitForTimeout(800);
  const tab=await surface(page2,"1 TAB MODE /app/approvals (PATH)");
  const apprBtns:any=await ev(page2,`() => Array.from(document.querySelectorAll("button,a")).map((b) => ({ tag: b.tagName, role: b.getAttribute("role"), text: (b.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 100), ariaLabel: b.getAttribute("aria-label") })).filter((b) => /approve|deny|reject/i.test(b.text + " " + (b.ariaLabel ?? "")))` as any);
  console.log("TAB-APPROVAL-BUTTONS "+JSON.stringify(apprBtns));
  // KANBAN
  const page3=await ctx.newPage(); await mockApi(page3);
  await page3.goto(BASE+"/app/#kanban"); await page3.waitForTimeout(1500);
  await page3.getByText(/Each project bound|Fixture task/).first().waitFor({state:"visible",timeout:15000}).catch(()=>undefined);
  await page3.waitForTimeout(600);
  const pre:any=await domSummary(page3);
  console.log("\n===== 2 KANBAN PRE headings="+JSON.stringify(pre.headings)+" unnamed="+pre.unnamedCount+" "+JSON.stringify(pre.unnamed)+" =====");
  const taskBtnCount=await page3.locator("[data-kanban-task-title]").count();
  console.log("KANBAN task-title-buttons="+taskBtnCount);
  if(taskBtnCount>0){ await page3.locator("[data-kanban-task-title]").first().click(); await page3.waitForTimeout(1200); } else { console.log("KANBAN no task button"); }
  const kan=await surface(page3,"2 KANBAN DIALOG open");
  const inside:any=await ev(page3,`() => { const dlg = document.querySelector('[role="dialog"]'); if (!dlg) return { found: false }; const norm = (s) => (s ?? "").replace(/\\s+/g, " ").trim(); const hs = Array.from(dlg.querySelectorAll("h1,h2,h3,h4,h5,h6")).map((h) => h.tagName.toLowerCase() + ':"' + norm(h.textContent).slice(0, 100) + '"'); const fields = Array.from(dlg.querySelectorAll("input,textarea,select,[role='combobox'],[role='textbox']")).map((el) => ({ tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), ariaLabel: el.getAttribute("aria-label"), labelledby: el.getAttribute("aria-labelledby"), id: el.id || null, placeholder: el.getAttribute("placeholder") })); const btns = Array.from(dlg.querySelectorAll("button")).map((b) => ({ text: norm(b.textContent).slice(0, 90), ariaLabel: b.getAttribute("aria-label"), expanded: b.getAttribute("aria-expanded") })); return { found: true, label: dlg.getAttribute("aria-label"), labelledby: dlg.getAttribute("aria-labelledby"), headings: hs, fields: fields, buttons: btns }; }` as any);
  console.log("KANBAN-DIALOG-INSIDE "+JSON.stringify(inside));
  console.log("KANBAN dialogs="+JSON.stringify(kan.dialogs)+" active="+JSON.stringify(kan.activeElement));

  // SUPPLEMENTAL: inert check on kanban dialog (page3 still open) + palette combobox specific + unnamed <i> identity
  const kanInert:any=await ev(page3, `() => { const norm=(s)=>(s??"").replace(/\\s+/g," ").trim(); const dlg=document.querySelector('[role="dialog"]'); const ahRoot=dlg?dlg.parentElement:null; const chain=[]; let el=dlg; while(el && chain.length<6){ chain.push({tag:el.tagName.toLowerCase(), ariaHidden:el.getAttribute("aria-hidden"), inert:el.hasAttribute("inert"), inertAttr:el.getAttribute("inert"), cls:(el.className||"").toString().slice(0,60)}); el=el.parentElement; } const navBtn=document.querySelector("nav button"); let focusResult=null; if(navBtn){ navBtn.focus(); focusResult={activeTag:document.activeElement?.tagName, activeText:norm(document.activeElement?.textContent).slice(0,60), navBtnTabIndex:navBtn.tabIndex}; } const icons=Array.from(document.querySelectorAll("i")).slice(0,6).map((i)=>({cls:(i.className||"").toString().slice(0,80), role:i.getAttribute("role"), ariaHidden:i.getAttribute("aria-hidden"), tabIndex:i.tabIndex, html:i.outerHTML.slice(0,160)})); return { chain:chain, focusResult:focusResult, icons:icons }; }`);
  console.log("KANBAN-INERT "+JSON.stringify(kanInert));
  await page3.keyboard.press("Escape"); await page3.waitForTimeout(700);
  const kanClosed:any=await domSummary(page3);
  console.log("KANBAN-AFTER-ESC dialogs="+JSON.stringify(kanClosed.dialogs)+" ariaHiddenFocusable="+JSON.stringify(kanClosed.ariaHiddenFocusable)+" active="+JSON.stringify(kanClosed.activeElement));
  // palette combobox specific on home page
  await page.keyboard.press("Meta+K"); await page.waitForTimeout(800);
  const palSpec:any=await ev(page, `() => { const norm=(s)=>(s??"").replace(/\\s+/g," ").trim(); const cb=document.querySelector('[aria-label="Command palette search"]'); if(!cb) return {found:false}; const ad=cb.getAttribute("aria-activedescendant"); const tgt=ad?document.getElementById(ad):null; const dlg=document.querySelector('[role="dialog"]'); const chain=[]; let el=dlg; while(el && chain.length<6){ chain.push({tag:el.tagName.toLowerCase(), ariaHidden:el.getAttribute("aria-hidden"), inert:el.hasAttribute("inert")}); el=el.parentElement; } return {found:true, role:cb.getAttribute("role"), expanded:cb.getAttribute("aria-expanded"), controls:cb.getAttribute("aria-controls"), activedescendant:ad, targetExists:!!tgt, targetText:tgt?norm(tgt.textContent).slice(0,80):null, targetSelected:tgt?tgt.getAttribute("aria-selected"):null, chain:chain}; }`);
  console.log("PALETTE-COMBOBOX-SPEC "+JSON.stringify(palSpec));
  await page.keyboard.press("ArrowDown"); await page.waitForTimeout(300);
  const palSpec2:any=await ev(page, `() => { const norm=(s)=>(s??"").replace(/\\s+/g," ").trim(); const cb=document.querySelector('[aria-label="Command palette search"]'); const ad=cb?cb.getAttribute("aria-activedescendant"):null; const tgt=ad?document.getElementById(ad):null; return {activedescendant:ad, targetExists:!!tgt, targetText:tgt?norm(tgt.textContent).slice(0,80):null, targetSelected:tgt?tgt.getAttribute("aria-selected"):null}; }`);
  console.log("PALETTE-COMBOBOX-AFTER-DOWN "+JSON.stringify(palSpec2));
  // clear-selection visibility in kanban
  await page.keyboard.press("Escape"); await page.waitForTimeout(600);
  await ctx.close(); console.log("\nPROBE DONE");
} finally { if(browser) await browser.close().catch(()=>undefined); server.kill("SIGTERM"); }
