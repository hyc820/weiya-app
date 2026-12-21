import{r as n,j as t}from"./vendor-react-BaDbhXja.js";import{u as _,d as l}from"./index-CEw4NJwE.js";import{u as H}from"./vendor-router-CDcMo-fb.js";import"./vendor-supabase-DlNZ_Rpy.js";const N=50,R=3,B={off:"未开启",top:"顶部",bottom:"底部",full:"全屏"};function V(){const{employee:c}=_(),S=H(),C=(c==null?void 0:c.role)==="admin",[x,h]=n.useState([]),[b,z]=n.useState(""),[D,T]=n.useState("off"),[k,p]=n.useState(""),[w,E]=n.useState(!1),[o,A]=n.useState(0),m=n.useRef(null),y=n.useRef(null),v=n.useRef(!0),j=n.useRef(null);n.useEffect(()=>{let e=!1;const r=async()=>{try{const a=await l.getDanmaku(m.current,50);if(e||!a.length)return;m.current=Number(a[a.length-1].id),h(g=>{const s=new Map(g.map(i=>[i.id,i]));return a.forEach(i=>s.set(i.id,i)),[...s.values()].sort((i,L)=>i.id-L.id).slice(-200)})}catch{}},u=async()=>{try{const[a,g]=await Promise.all([l.getDanmakuMode(),l.getDanmakuVersion().catch(()=>null)]);if(e)return;if(T(a),j.current!==null&&g!==j.current){const s=await l.getDanmaku(null,50);if(e)return;m.current=s.length?Number(s[s.length-1].id):null,h(s)}j.current=g}catch{}};r(),u();const f=setInterval(()=>{document.hidden||r()},2e3),d=setInterval(()=>{document.hidden||u()},5e3);return()=>{e=!0,clearInterval(f),clearInterval(d)}},[]),n.useEffect(()=>{const e=y.current;e&&v.current&&(e.scrollTop=e.scrollHeight)},[x]),n.useEffect(()=>{if(o<=0)return;const e=setTimeout(()=>A(r=>r-1),1e3);return()=>clearTimeout(e)},[o]);const O=()=>{const e=y.current;e&&(v.current=e.scrollHeight-e.scrollTop-e.clientHeight<40)},I=e=>{const r=Array.from(e.target.value).slice(0,N).join("");z(r),k&&p("")},F=async()=>{const e=b.trim();if(!e){p("先写点什么再发吧");return}if(!(w||o>0)){E(!0),p("");try{const r=C?await l.sendOfficialDanmaku(c.id,e):await l.sendDanmaku(c.id,e);r!=null&&r.id&&(m.current=Math.max(m.current||0,Number(r.id)),h(u=>{const f=new Map(u.map(d=>[d.id,d]));return f.set(r.id,r),[...f.values()].sort((d,a)=>d.id-a.id).slice(-200)})),z(""),A(R),v.current=!0}catch(r){p(r.message||"发送失败")}finally{E(!1)}}},M=Array.from(b).length;return t.jsxs("div",{className:"dm-page",children:[t.jsx("style",{children:`
        .dm-page {
          height: 100vh;
          display: flex;
          flex-direction: column;
          background: radial-gradient(circle at 50% 0%, #241021 0%, #120a12 45%, #08060a 100%);
          color: #fff;
          font-family: inherit;
          overflow: hidden;
        }
        .dm-header {
          flex-shrink: 0;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 14px 16px;
          background: rgba(255,255,255,.04);
          border-bottom: 1px solid rgba(255,255,255,.07);
        }
        .dm-back {
          border: none;
          background: rgba(255,255,255,.1);
          color: #fff;
          width: 34px;
          height: 34px;
          border-radius: 50%;
          font-size: 16px;
          cursor: pointer;
        }
        .dm-title {
          font-size: 16px;
          font-weight: 800;
          letter-spacing: 1px;
        }
        .dm-mode {
          margin-left: auto;
          font-size: 11px;
          color: rgba(255,255,255,.55);
          border: 1px solid rgba(255,255,255,.14);
          border-radius: 999px;
          padding: 4px 10px;
          white-space: nowrap;
        }
        .dm-tip {
          flex-shrink: 0;
          padding: 8px 16px;
          font-size: 11px;
          color: rgba(255,255,255,.42);
          text-align: center;
          background: rgba(255,209,102,.05);
          border-bottom: 1px solid rgba(255,255,255,.05);
        }
        .dm-list {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          padding: 12px 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          -webkit-overflow-scrolling: touch;
        }
        .dm-msg {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 9px 12px;
          border-radius: 14px;
          background: rgba(255,255,255,.055);
          border: 1px solid rgba(255,255,255,.06);
          animation: dm-in .22s ease-out;
        }
        .dm-name {
          flex-shrink: 0;
          color: #FFD166;
          font-size: 13px;
          font-weight: 700;
          padding-top: 1px;
        }
        .dm-text {
          font-size: 15px;
          line-height: 1.45;
          word-break: break-word;
          white-space: pre-wrap;
        }
        .dm-msg.highlight {
          background: linear-gradient(135deg, rgba(255,209,102,.95), rgba(255,143,31,.9));
          border-color: rgba(255,255,255,.4);
        }
        .dm-msg.highlight .dm-name {
          color: #7A2E00;
        }
        .dm-msg.highlight .dm-text {
          color: #3A1600;
        }
        .dm-flag {
          flex-shrink: 0;
          font-size: 13px;
        }
        .dm-empty {
          margin: auto;
          text-align: center;
          color: rgba(255,255,255,.35);
          font-size: 14px;
          line-height: 1.8;
          padding: 24px;
        }
        .dm-inputbar {
          flex-shrink: 0;
          padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
          background: rgba(12,8,14,.96);
          border-top: 1px solid rgba(255,255,255,.08);
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .dm-inputrow {
          display: flex;
          align-items: flex-end;
          gap: 8px;
        }
        .dm-input {
          flex: 1;
          min-width: 0;
          resize: none;
          border: 1px solid rgba(255,255,255,.13);
          background: rgba(255,255,255,.07);
          color: #fff;
          border-radius: 12px;
          padding: 10px 12px;
          font-size: 15px;
          line-height: 1.4;
          font-family: inherit;
          outline: none;
          max-height: 96px;
        }
        .dm-input:focus {
          border-color: rgba(255,209,102,.55);
        }
        .dm-send {
          flex-shrink: 0;
          border: none;
          border-radius: 12px;
          padding: 11px 18px;
          font-size: 15px;
          font-weight: 800;
          font-family: inherit;
          color: #3A1600;
          background: linear-gradient(135deg, #FFD166, #FF8F1F);
          cursor: pointer;
          min-width: 68px;
        }
        .dm-send:disabled {
          opacity: .45;
          cursor: default;
        }
        .dm-meta {
          display: flex;
          justify-content: space-between;
          font-size: 11px;
          color: rgba(255,255,255,.4);
          padding: 0 2px;
        }
        .dm-error {
          color: #FF8A8A;
          font-size: 12px;
          padding: 0 2px;
        }
        @keyframes dm-in {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}),t.jsxs("div",{className:"dm-header",children:[t.jsx("button",{className:"dm-back",onClick:()=>S("/"),children:"←"}),t.jsx("span",{className:"dm-title",children:"💬 现场弹幕"}),t.jsxs("span",{className:"dm-mode",children:["大屏弹幕：",B[D]]})]}),t.jsxs("div",{className:"dm-tip",children:["实名发送，全公司可见 · 每条最多 ",N," 字，",R," 秒内限发 1 条"]}),t.jsx("div",{className:"dm-list",ref:y,onScroll:O,children:x.length===0?t.jsxs("div",{className:"dm-empty",children:["还没有人发弹幕",t.jsx("br",{}),"来抢第一条吧 👋"]}):x.map(e=>t.jsxs("div",{className:`dm-msg${e.is_highlight?" highlight":""}`,children:[e.is_highlight&&t.jsx("span",{className:"dm-flag",children:"📢"}),t.jsxs("span",{className:"dm-name",children:[e.name,"："]}),t.jsx("span",{className:"dm-text",children:e.content})]},e.id))}),t.jsxs("div",{className:"dm-inputbar",children:[k&&t.jsx("div",{className:"dm-error",children:k}),t.jsxs("div",{className:"dm-inputrow",children:[t.jsx("textarea",{className:"dm-input",rows:1,value:b,placeholder:"说点什么…（支持手机自带 emoji）",onChange:I,onKeyDown:e=>{e.key==="Enter"&&!e.shiftKey&&(e.preventDefault(),F())}}),t.jsx("button",{className:"dm-send",disabled:w||o>0||M===0,onClick:F,children:o>0?`${o}s`:w?"发送中":"发送"})]}),t.jsxs("div",{className:"dm-meta",children:[t.jsx("span",{children:D==="off"?"大屏当前未开启弹幕，开启后会实时展示":"发送后会实时出现在现场大屏"}),t.jsxs("span",{children:[M,"/",N]})]})]})]})}export{V as default};
