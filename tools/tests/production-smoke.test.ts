import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { expect, it, vi } from "vitest";

it("boots the built split bundles and shows ARRR despite a failed signed-fees endpoint", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const version = JSON.parse(readFileSync(resolve("package.json"), "utf8")).version;
  vi.stubGlobal("indexedDB",new IDBFactory());vi.stubGlobal("IDBKeyRange",IDBKeyRange);
  vi.stubGlobal("XMLHttpRequest",class extends EventTarget {
    onloadend=null;onreadystatechange=null;onabort=null;status=200;statusText="OK";readyState=0;responseText="100";response="100";responseURL="http://localhost:3000/";
    upload=new EventTarget();open(){this.readyState=1;}setRequestHeader(){}getAllResponseHeaders(){return "content-type: application/json\r\n";}send(){setTimeout(()=>{this.readyState=4;this.onloadend?.();this.onreadystatechange?.();},1);}abort(){this.onabort?.();}
  });
  vi.stubGlobal("ResizeObserver", class { observe(){} unobserve(){} disconnect(){} });
  window.matchMedia = () => ({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;},media:"",onchange:null});
  const request=async payload => payload.action === "GET_USER_ACCOUNT" ? {address:"Q-test-account",publicKey:"public"}
    : payload.action === "GET_ACCOUNT_NAMES" ? [] : payload.action === "IS_USING_PUBLIC_NODE" ? false
    : payload.action === "GET_WALLET_BALANCE" ? "5.00000000" : 10000;
  vi.stubGlobal("qortalRequest",request); vi.stubGlobal("qortalRequestWithTimeout",request);
  const offer=coin=>({qortalAtAddress:"AT-test",qortalCreator:"Q-test-seller",qortalCreatorTradeAddress:"trade-address",qortAmount:10,expectedForeignAmount:1,foreignAmount:1,foreignBlockchain:coin,mode:"OFFERING",timestamp:Date.now()});
  vi.stubGlobal("WebSocket",class {static OPEN=1;readyState=1;onopen;onmessage;onclose;constructor(url){setTimeout(()=>{this.onopen?.({});this.onmessage?.({data:JSON.stringify(url.includes("tradepresence")?[{tradeAddress:"trade-address",timestamp:Date.now()+600000}]:url.includes("tradeoffers")?[offer(new URL(url).searchParams.get("foreignBlockchain"))]:[])});},1);}send(){}close(){this.onclose?.({reason:"forced"});}});
  vi.stubGlobal("fetch",async (url)=>({ok:!String(url).includes("signedfees"),status:String(url).includes("signedfees")?503:200,json:async()=>String(url).includes("tradefees")?{fundingFee:10000,refundFee:10000}:String(url).includes("tradeoffers")?[offer("LITECOIN")]:String(url).includes("/addresses/balance")?100:String(url).includes("/names/primary")?{}:[]}));
  document.body.innerHTML='<div id="root"></div>';
  const html=readFileSync(resolve("dist/index.html"),"utf8");
  const entry=html.match(/src="\.\/assets\/([^"]+\.js)"/)[1];
  await import(/* @vite-ignore */ resolve("dist/assets",entry));
  const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error(document.body.textContent);};
  await wait(()=>document.body.textContent.includes(version));
  const select=document.querySelector('[role="combobox"]');
  expect(select).not.toBeNull();select.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));
  await wait(()=>document.querySelectorAll('[role="option"]').length>0);
  const pirate=[...document.querySelectorAll('[role="option"]')].find(row=>row.textContent.includes("ARRR"));
  expect(pirate).toBeTruthy();pirate.dispatchEvent(new MouseEvent("click",{bubbles:true}));
  await wait(()=>[...document.querySelectorAll("button")].some(button=>button.textContent === "BUY"));
  expect(document.body.textContent).toContain("ARRR");
  expect(document.body.textContent).toContain("Open Market Sell Orders");
  expect(errors.mock.calls.every(call=>String(call[0]).includes("Unable to load signed fees"))).toBe(true);
});
