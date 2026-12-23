import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { expect, it, vi } from "vitest";

it("shows coin icons, balances and fee details without signing or requiring ARRR signed fees", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const version = JSON.parse(readFileSync(resolve("package.json"), "utf8")).version;
  vi.stubGlobal("indexedDB",new IDBFactory());vi.stubGlobal("IDBKeyRange",IDBKeyRange);
  let qortResponse: unknown = {value:123.45678901};
  let completedBalanceRequests = 0;
  vi.stubGlobal("XMLHttpRequest",class extends EventTarget {
    onloadend=null;onreadystatechange=null;onabort=null;status=200;statusText="OK";readyState=0;responseText="";response="";responseURL="http://localhost:3000/";
    upload=new EventTarget();open(){this.readyState=1;}setRequestHeader(){}getAllResponseHeaders(){return "content-type: application/json\r\n";}
    send(){this.responseText=JSON.stringify(qortResponse);this.response=this.responseText;setTimeout(()=>{this.readyState=4;this.onloadend?.();this.onreadystatechange?.();completedBalanceRequests++;},1);}abort(){this.onabort?.();}
  });
  vi.stubGlobal("ResizeObserver", class { observe(){} unobserve(){} disconnect(){} });
  window.matchMedia = () => ({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;},media:"",onchange:null});
  let signingRequests=0;
  let buyRequests=0;
  const request=async payload => payload.action === "CREATE_TRADE_BUY_ORDER" ? (++buyRequests, false) : payload.action === "SIGN_FOREIGN_FEES" ? (++signingRequests, true) : payload.action === "GET_USER_ACCOUNT" ? {address:"Q-test-account",publicKey:"public"}
    : payload.action === "GET_ACCOUNT_NAMES" ? [] : payload.action === "IS_USING_PUBLIC_NODE" ? false
    : payload.action === "GET_WALLET_BALANCE" ? "5.00000000" : 10000;
  vi.stubGlobal("qortalRequest",request); vi.stubGlobal("qortalRequestWithTimeout",request);
  const offer=coin=>({qortalAtAddress:"AT-test",qortalCreator:"Q-test-seller",qortalCreatorTradeAddress:"trade-address",qortAmount:10,tradeTimeout:120,qortBalance:"11",expectedForeignAmount:1,foreignAmount:1,foreignBlockchain:coin,mode:"OFFERING",timestamp:Date.now()});
  vi.stubGlobal("WebSocket",class {static OPEN=1;readyState=1;onopen;onmessage;onclose;constructor(url){setTimeout(()=>{this.onopen?.({});this.onmessage?.({data:JSON.stringify(url.includes("tradepresence")?[{tradeAddress:"trade-address",timestamp:Date.now()+600000}]:url.includes("tradeoffers")?[offer(new URL(url).searchParams.get("foreignBlockchain"))]:[])});},1);}send(){}close(){this.onclose?.({reason:"forced"});}});
  vi.stubGlobal("fetch",async (url)=>({ok:!String(url).includes("/signedfees"),status:String(url).includes("/signedfees")?503:200,json:async()=>String(url).includes("/unsignedfees/")?[{atAddress:"AT-test",fee:10000,timestamp:1}]:String(url).includes("/crosschain/trade/")?{foreignBlockchain:"PIRATECHAIN"}:String(url).includes("tradefees")?{fundingFee:10000,refundFee:10000}:String(url).includes("tradeoffers")?[offer(new URL(String(url),"http://localhost").searchParams.get("foreignBlockchain"))]:String(url).includes("/addresses/balance")?100:String(url).includes("/names/primary")?{}:[]}));
  document.body.innerHTML='<div id="root"></div>';
  const html=readFileSync(resolve("dist/index.html"),"utf8");
  const entry=html.match(/src="\.\/assets\/([^"]+\.js)"/)[1];
  await import(/* @vite-ignore */ resolve("dist/assets",entry));
  const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error(document.body.textContent);};
  await wait(()=>document.body.textContent.includes(version));
  await wait(()=>document.body.textContent.includes("123.45678901 QORT"));
  expect(document.body.textContent).not.toContain("NaN QORT");
  const select=document.querySelector('[role="combobox"]');
  expect(select).not.toBeNull();select.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));
  await wait(()=>document.querySelectorAll('[role="option"]').length>0);
  // These icons must be ready without a separate QDN asset request on first open.
  for (const option of document.querySelectorAll('[role="option"]')) {
    expect(option.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  }
  const dgb=[...document.querySelectorAll('[role="option"]')].find(row=>row.textContent.includes("DGB"));
  expect(dgb).toBeTruthy();
  const dgbSource=dgb.querySelector("img").getAttribute("src");
  expect(Buffer.from(dgbSource.split(",")[1],"base64")).toEqual(readFileSync(resolve("src/assets/img/dgb.png")));
  dgb.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>select.textContent.includes("DGB"));
  await wait(()=>document.body.textContent.includes("Unlocking fee: 0.00010000 DGB"));
  expect(select.querySelector("img").getAttribute("src")).toBe(dgbSource);
  select.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));
  await wait(()=>document.querySelectorAll('[role="option"]').length>0);
  const pirate=[...document.querySelectorAll('[role="option"]')].find(row=>row.textContent.includes("ARRR"));
  qortResponse=0;
  expect(pirate).toBeTruthy();pirate.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>document.body.textContent.includes("0 QORT"));
  await wait(()=>[...document.querySelectorAll("button")].some(button=>button.textContent === "BUY"));
  expect(document.body.textContent).toContain("ARRR");
  expect(document.body.textContent).toContain("Open Market Sell Orders");
  await wait(()=>document.body.textContent.includes("Estimated buyer fees per offer: 0.00020000 ARRR"));
  expect(document.body.textContent).toContain("Redeem/refund reserve: 0.00010000 ARRR");
  // A listed ARRR order that fails the fresh AT check must never reach the bridge.
  const row = () => document.querySelector('.ag-center-cols-container [row-id="AT-test"]');
  await wait(row);
  document.querySelector('[row-id="AT-test"] input[type="checkbox"]').click();
  const buy = [...document.querySelectorAll("button")].find(button => button.textContent === "BUY");
  await wait(() => !buy.disabled);
  buy.click();
  await wait(() => document.body.textContent.includes("Nothing was bought."));
  expect(buyRequests).toBe(0);
  const refusal = [...document.querySelectorAll('[role="dialog"]')].find(dialog => dialog.textContent.includes("Nothing was bought."));
  [...refusal.querySelectorAll("button")].find(button => button.textContent === "Close").click();
  const review=[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Review fee announcements"));
  expect(review).toBeTruthy();review.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>document.body.textContent.includes("Offer: AT-test"));
  await wait(()=>[...document.querySelectorAll('[role="dialog"]')].some(dialog=>dialog.textContent.includes("0.00010000 ARRR")));
  expect(signingRequests).toBe(0);
  const feeDialog=[...document.querySelectorAll('[role="dialog"]')].find(dialog=>dialog.textContent.includes("Fee announcements"));
  const closeReview=[...feeDialog.querySelectorAll("button")].find(button=>button.textContent === "Close");
  closeReview.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  const sellTab=[...document.querySelectorAll("div")].find(element=>element.textContent === "Sell QORT");
  expect(sellTab).toBeTruthy();sellTab.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  const newSell=[...document.querySelectorAll("button")].find(button=>button.textContent === "New Sell Order");
  expect(newSell).toBeTruthy();newSell.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>[...document.querySelectorAll('[role="dialog"]')].some(dialog=>dialog.textContent.includes("New Sell Order - QORT for ARRR")));
  const sellDialog=[...document.querySelectorAll('[role="dialog"]')].find(dialog=>dialog.textContent.includes("New Sell Order - QORT for ARRR"));
  expect(sellDialog.textContent).toContain("0.01 QORT for AT execution");
  expect(sellDialog.textContent).toContain("Estimated buyer fees per offer: 0.00020000 ARRR");
  const closeSell=[...sellDialog.querySelectorAll("button")].find(button=>button.textContent === "Close");
  closeSell.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  // A failed/malformed refresh must preserve a real zero, not invent a balance.
  const previousRequests=completedBalanceRequests;
  qortResponse={error:500,value:"999",message:"Unavailable"};
  select.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));
  await wait(()=>document.querySelectorAll('[role="option"]').length>0);
  const litecoin=[...document.querySelectorAll('[role="option"]')].find(row=>row.textContent.includes("LTC"));
  expect(litecoin).toBeTruthy();litecoin.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>completedBalanceRequests>previousRequests);
  await new Promise(resolve=>setTimeout(resolve,30));
  expect(document.body.textContent).toContain("0 QORT");
  expect(document.body.textContent).not.toContain("NaN QORT");
  expect(document.body.textContent).not.toContain("999 QORT");
  expect(errors.mock.calls.every(call=>String(call[0]).includes("Unable to load signed fees"))).toBe(true);
});
