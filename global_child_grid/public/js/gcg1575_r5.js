(() => {
  "use strict";
  let serial = 0;
  function install(g) {
    if (!g || g.__gcg || g.template || g.df?.fieldtype !== "Table" ||
        !g.frm || !g.wrapper || typeof g.setup_visible_columns !== "function" ||
        typeof g.reset_grid !== "function") return;
    const box = g.wrapper.find(".form-grid-container").first();
    if (!box.length) return;
    const id = "gcg-" + (++serial);
    box.addClass(id);
    const native = g.setup_visible_columns;
    g.__gcg = true;
    g.setup_visible_columns = function (...args) {
      if (this.visible_columns?.length) return native.apply(this,args);
      const result = native.apply(this,args);
      const original = this.visible_columns;
      try {
        // v15 returns false when the native width budget is exhausted.
        if (result === false) {
          const custom = this.user_defined_columns?.length;
          const fields = custom ? this.user_defined_columns : this.editable_fields || this.docfields;
          const expanded = original.slice();
          const seen = new Set(original.map(([df]) => df.fieldname));
          for (const entry of fields) {
            const df = custom ? entry : this.fields_map[entry.fieldname];
            if (!df || seen.has(df.fieldname) || df.hidden ||
                (!this.editable_fields && !df.in_list_view) ||
                !this.frm.get_perm(df.permlevel, "read") ||
                frappe.model.layout_fields.includes(df.fieldtype)) continue;
            seen.add(df.fieldname);
            expanded.push([df, Number(df.columns) || 1]);
          }
          this.visible_columns = expanded;
        }

      } catch (error) {
        this.visible_columns = original;

        console.warn("Global Child Grid reverted to native layout",error);
        return result;
      }
    };
    if (g.visible_columns?.length) g.reset_grid();
  }
  function attach(frm) {
    if (!frm) return;
    for (const field of new Set([...(frm.grids || []), ...Object.values(frm.fields_dict || {})])) {
      try { install(field.grid || field); } catch (error) { console.error("Global Child Grid",error); }
    }
  }
  $(document).on("form-refresh.global_child_grid", (_,frm) => attach(frm));
  window.globalChildGrid = {version:"15.75-r5", check:()=>console.table(
    [...document.querySelectorAll(".form-grid-container")].filter(e=>e.clientWidth).map(e=>({
      field:e.closest("[data-fieldname]")?.dataset.fieldname,
      extended:/gcg-[0-9]/.test(e.className), width:e.clientWidth, content:e.scrollWidth,
      scrollable:e.scrollWidth>e.clientWidth && ["auto","scroll"].includes(getComputedStyle(e).overflowX)
    })))};
  const selector = ".grid-field > .form-grid-container";
  const ctx = document.createElement("canvas").getContext("2d");
  const sheet = document.createElement("style");
  sheet.textContent = `
    .gcg-fit {overflow-x:auto!important;max-width:100%;min-width:0}
    .gcg-fit > .form-grid {min-width:var(--gcg-total)!important;width:100%}
    .gcg-line {display:flex!important;flex-wrap:nowrap!important}
    .gcg-line > .col {flex:0 0 var(--gcg-w,40px)!important;
      min-width:var(--gcg-w,40px)!important;max-width:var(--gcg-w,40px)!important}
    .gcg-line > .col:last-child {margin-inline-start:auto}
  `;
  document.head.appendChild(sheet);
  function widthOf(cell,heading=false) {
    const control=cell.querySelector("input:not([type=hidden]),textarea,select");
    const edit=control && control.getClientRects().length && !heading;
    const node=edit?control:(cell.querySelector(".static-area")||cell);
    const css=getComputedStyle(node), outer=getComputedStyle(cell);
    const px=x=>parseFloat(x)||0;
    const em=px(css.fontSize);
    const edges=s=>px(s.paddingLeft)+px(s.paddingRight)+px(s.borderLeftWidth)+px(s.borderRightWidth);
    ctx.font=css.fontStyle+" "+css.fontWeight+" "+css.fontSize+" "+css.fontFamily;
    if("letterSpacing" in ctx)ctx.letterSpacing=px(css.letterSpacing)+"px";
    let value=edit ? (control.selectedOptions?.[0]?.text ?? control.value) : node.textContent;
    if(edit && control.type==="password")value="•".repeat(value.length);
    if(css.textTransform==="uppercase")value=value.toUpperCase();
    const text=ctx.measureText(value.replace(/\s+/g," ").trim()).width;
    let icons=0;
    for(const icon of cell.querySelectorAll('svg,img,input[type=checkbox],.link-btn,.clear-link-btn')){
      if(icon.parentElement.closest('.link-btn,.clear-link-btn'))continue;
      icons+=icon.getBoundingClientRect().width;
    }
    const allowance=(edit && (control.tagName==="SELECT" || control.hasAttribute("list")))?em*1.5:0;
    return Math.ceil(text+icons+edges(outer)+(node===cell?0:edges(css))+allowance+em*0.8);
  }
  function fit(box) {
    if (!box.clientWidth) return;
    const rows=[...box.querySelectorAll(":scope > .form-grid > .grid-heading-row > .grid-row > .data-row, :scope > .form-grid > .grid-body > .rows > .grid-row > .data-row")];
    const head=rows[0];
    if (!head) return;
    const columns=[...head.children].filter(c=>c.matches(".grid-static-col[data-fieldname]"));
    if(!columns.length) return;

    const indexes=columns.map(c=>Array.prototype.indexOf.call(head.children,c));
    const sizes=columns.map(c=>widthOf(c,true));
    for(const row of rows.slice(1)) indexes.forEach((idx,i)=>{
      const c=row.children[idx];
      if(!c || c.classList.contains("search"))return;
      sizes[i]=Math.max(sizes[i],widthOf(c));
    });
    const extra=[...head.children].filter(c=>!columns.includes(c)&&getComputedStyle(c).display!=="none").length*40;
    for(const row of rows){
      row.classList.add("gcg-line");
      indexes.forEach((idx,i)=>row.children[idx]?.style.setProperty("--gcg-w",sizes[i]+"px"));
    }
    box.style.setProperty("--gcg-total",sizes.reduce((x,y)=>x+y,extra+4)+"px");
    box.classList.add("gcg-fit");
  }
  const watched=new WeakSet(), dirty=new Set();
  let frame;
  function queue(box){
    if(!box)return;
    dirty.add(box);
    if(!frame)frame=requestAnimationFrame(()=>{
      frame=0;
      const pending=[...dirty];dirty.clear();
      for(const el of pending) if(el.isConnected) fit(el);
    });
  }
  const resize=new ResizeObserver(entries=>entries.forEach(e=>queue(e.target)));
  function watch(box){
    if(watched.has(box))return;
    watched.add(box);resize.observe(box);queue(box);
  }
  function scan(){
    attach(window.cur_frm);
    document.querySelectorAll(selector).forEach(watch);
  }
  function start(){
    scan();
    new MutationObserver(records=>{
      let added=false;
      for(const r of records){
        const el=r.target.nodeType===1?r.target:r.target.parentElement;
        queue(el?.closest(selector));
        for(const n of r.addedNodes) if(n.nodeType===1 &&
          (n.matches(".grid-field,.form-grid-container")||n.querySelector(".form-grid-container"))) added=true;
      }
      if(added)scan();
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
    for(const event of ["input","change","focusin","focusout"]) document.addEventListener(event,e=>queue(e.target.closest?.(selector)),true);
    document.fonts.ready.then(()=>document.querySelectorAll(selector).forEach(queue));
  }
  if(document.body)start();else document.addEventListener("DOMContentLoaded",start);
  console.info("Global Child Grid 15.75-r5 loaded");
})();

frappe.dom.set_style(`
    .gcg-fit {
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
    }

    .gcg-fit::-webkit-scrollbar {
        height: 14px !important;
    }

    .gcg-fit::-webkit-scrollbar-track {
        background: #e5e7eb;
        border-radius: 10px;
    }

    .gcg-fit::-webkit-scrollbar-thumb {
        background: #94a3b8;
        border-radius: 10px;
        border: 2px solid #e5e7eb;
    }

    .gcg-fit::-webkit-scrollbar-thumb:hover {
        background: #475569;
    }
`);

/* Global Child Grid - Scrollbar Styling */

frappe.dom.set_style(`
    body .grid-field .form-grid-container.gcg-fit {
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
    }

    body .grid-field .form-grid-container.gcg-fit::-webkit-scrollbar {
        height: 14px !important;
    }

    body .grid-field .form-grid-container.gcg-fit::-webkit-scrollbar-thumb {
        background: #64748b !important;
        border-radius: 8px !important;
    }

    body .grid-field .form-grid-container.gcg-fit::-webkit-scrollbar-thumb:hover {
        background: #475569 !important;
    }

    body .grid-field .form-grid-container.gcg-fit::-webkit-scrollbar-track {
        background: #e2e8f0 !important;
    }
`);
