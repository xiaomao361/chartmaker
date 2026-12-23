// Host-neutral reader. Bundle text is never HTML, a URL, an ID or a CSS selector.
(function (global) {
  "use strict";

  const E = global.ChartmakerEngine;
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const active = new WeakMap();
  const business = {pending: "待确认", confirmed: "已确认", reconfirmation_required: "待重新确认", unknown: "未知"};
  const change = {added: "新增规则", removed: "移除规则", backfill: "补录，历史未覆盖",
    changed: "行为定义变化", unchanged: "行为定义一致", unknown: "结果影响未知"};
  const impact = {changed: "结果改变", unchanged: "结果不变", added: "新增适用范围", removed: "移除适用范围", unknown: "未知"};
  const coverage = {complete: "完整分析", partial: "部分分析", display_only: "仅展示"};
  const branches = rule => [...rule.branches, rule.default];

  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.flat().filter(child => child !== null && child !== undefined));
    return node;
  }
  const box = (cls, ...children) => el("div", cls, ...children);
  const note = text => el("p", "cm-note", text);
  const title = text => el("h2", "", text);
  const section = (name, ...items) => el("section", "cm-section", el("h3", "", name), ...items);
  const more = (name, ...items) => el("details", "cm-more", el("summary", "", name), ...items);
  const list = items => items.length ? el("ul", "", items.map(text => el("li", "", text))) : note("暂未记录。");
  const pill = (text, tone = "") => el("span", "cm-pill " + tone, text);
  const warning = text => box("cm-warn", text);
  function button(text, fn, cls = "cm-action", current = false) {
    const node = el("button", cls, text);
    node.type = "button";
    if (current) node.setAttribute("aria-current", "true");
    node.addEventListener("click", fn);
    return node;
  }

  function select(name, items, format, current, onChange) {
    const names = items.map(format);
    const unique = new Set(names).size === items.length;
    const node = el("select", "", names.map((text, i) => {
      const option = el("option", "", unique ? text : (i + 1) + " · " + text);
      option.value = String(i);
      return option;
    }));
    node.setAttribute("aria-label", name);
    node.selectedIndex = Math.max(0, items.indexOf(current));
    if (onChange) node.addEventListener("change", () => onChange(items[node.selectedIndex]));
    return el("label", "cm-field", el("span", "", name), node);
  }

  function table(headers, rows) {
    const row = (cells, tag) => el("tr", "", cells.map(cell => el(tag, "", cell)));
    const outer = box("cm-scroll", el("table", "", el("thead", "", row(headers, "th")),
      el("tbody", "", rows.map(cells => row(cells, "td")))));
    outer.tabIndex = 0;
    return outer;
  }

  function stateTags(state) {
    return box("cm-tags",
      pill("业务" + business[state.business], state.business === "confirmed" ? "cm-good" : "cm-attn"),
      state.technical === "reviewed" ? pill("技术已核对", "cm-good") : pill("技术待复核", "cm-attn"),
      state.backfill ? pill("补录") : null);
  }

  function scope(module) {
    const n = module.questions.length;
    if (!n) return "范围未知";
    const count = module.questions.filter(q => q.rule).length;
    return (!count ? "未梳理" : count === n ? "约定范围已梳理" : "部分梳理") + " · " + count + "/" + n;
  }

  // Both maps and executable rules use the same SVG primitives. Positions are
  // independent of browser measurements so hidden tabs and private iframes work.
  function svgElement(tag, attrs, text) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function wrapLabel(text, capacity) {
    const lines = [];
    let line = "", size = 0;
    for (const ch of text.replace(/\s+/g, " ").trim()) {
      const units = /[a-z0-9 .,()/:-]/.test(ch) ? .61 : 1;
      if (size + units > capacity) {
        lines.push(line.trim());
        line = ""; size = 0;
      }
      line += ch;
      size += units;
    }
    return [...lines, line.trim()];
  }

  function measureNode(kind, label) {
    const diamond = kind === "decision";
    // A short predicate such as “申请状态 = 待客服审核” fits on one line.
    const lines = wrapLabel(label, diamond ? 11.5 : 13);
    const w = diamond ? 254 : 218;
    const h = diamond ? Math.max(76, 56 * lines.length) : 23 + 21 * lines.length;
    return {kind, label, lines, w, h};
  }

  function drawing(name, cls) {
    const svg = svgElement("svg", {class:"cm-chart " + cls, role:"group", "aria-label":name});
    const rails = svgElement("g", {class:"cm-rails"});
    const labels = svgElement("g", {class:"cm-labels", "aria-hidden":"true"});
    const nodes = svgElement("g", {class:"cm-nodes"});
    svg.append(rails, labels, nodes);
    const panel = box("cm-node-detail");
    panel.setAttribute("aria-live", "polite");
    const viewport = box("cm-viewport", svg);
    const paths = [];
    viewport.tabIndex = 0;
    viewport.setAttribute("aria-label", name);
    const frame = box("cm-drawing", panel, viewport);
    let selected;
    function clear() {
      selected?.removeAttribute("aria-pressed");
      panel.replaceChildren();
      if (selected) highlight(null);
      selected = undefined;
    }
    // Only adjacent edges are highlighted. A selection is not an execution trace.
    function highlight(id) {
      for (const {group, caption} of paths) {
        const related = id != null && (group.dataset.from === id || group.dataset.to === id);
        group.classList.toggle("is-related", related);
        caption?.classList.toggle("is-related", related);
      }
    }
    function node(n, tone, info, full = n.label) {
      const {x, y, w, h, lines, kind} = n;
      const group = svgElement("g", {class:"cm-node", "data-kind":kind, "data-tone":tone,
        transform:"translate(" + x + " " + y + ")", "aria-label":full});
      const shape = kind === "decision"
        ? svgElement("polygon", {points:[0,-h/2,w/2,0,0,h/2,-w/2,0].join(" ")})
        : svgElement("rect", {x:-w/2, y:-h/2, width:w, height:h,
          rx:kind === "start" || kind === "end" ? h/2 : 6});
      group.append(svgElement("title", {}, full), shape);
      lines.forEach((line, i) => group.append(svgElement("text",
        {x:0, y:5 + (i - (lines.length - 1) / 2) * 21}, line)));
      if (info) {
        const open = event => {
          clear();
          selected = group;
          group.setAttribute("aria-pressed", "true");
          if (group.dataset.node) highlight(group.dataset.node);
          const close = button("收起", () => {
            clear();
            group.focus({preventScroll:true});
          }, "cm-link");
          panel.replaceChildren(box("cm-detail-body", ...info()), close);
          if (event.isTrusted && frame.lastElementChild === panel) {
            panel.scrollIntoView?.({block:"nearest", inline:"nearest"});
          }
        };
        group.setAttribute("role", "button");
        group.setAttribute("tabindex", "0");
        group.addEventListener("click", open);
        group.addEventListener("keydown", event => {
          if (event.key === "Escape" && selected === group) clear();
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open(event);
            (panel.querySelector("button") || panel).focus({preventScroll:true});
          }
        });
      }
      nodes.append(group);
      return group;
    }
    // A distinct arrowhead at the actual port, with no document-wide marker IDs.
    function edge(points, label, anchor, state = "") {
      const [x, y] = points.at(-1), [px, py] = points.at(-2);
      const angle = Math.atan2(y - py, x - px) * 180 / Math.PI;
      const group = svgElement("g", {class:"cm-connector " + state, role:"img",
        "aria-label":label || "继续"});
      group.append(svgElement("path", {d:"M" + points.map(p => p.join(" ")).join(" L")}),
        svgElement("polygon", {points:"0,0 -9,-4 -9,4", transform:"translate(" + x + " " + y + ") rotate(" + angle + ")"}));
      rails.append(group);
      paths.push({points, group, label, anchor, state});
      return group;
    }

    // Route labels only after every segment is known. A white break at an
    // unrelated crossing distinguishes it from a shared stem or a junction.
    function annotate() {
      const vertical = [];
      for (const {points,group} of paths) {
        for (let i = 1; i < points.length; i++) {
          const [x,y] = points[i], [px,py] = points[i-1];
          if (x === px) vertical.push({x, low:Math.min(y,py), high:Math.max(y,py), group});
        }
      }
      for (const {group} of paths) {
        if (group.classList.contains("is-active")) rails.append(group);
      }
      const cross = svgElement("g", {class:"cm-crossings", "aria-hidden":"true"});
      rails.append(cross);
      for (const path of paths) {
        const {points,group,label,anchor,state} = path;
        const [x,y] = anchor;
        let center = x;
        for (let i = 1; i < points.length; i++) {
          const [ax,ay] = points[i-1], [bx,by] = points[i];
          if (ay !== by) continue;
          const lo = Math.min(ax,bx), hi = Math.max(ax,bx);
          const stops = new Set([lo,hi]);
          for (const v of vertical) {
            if (v.group === group || v.x <= lo || v.x >= hi || v.low > ay || v.high < ay) continue;
            stops.add(v.x);
            if (v.low === ay || v.high === ay) continue;
            const bridge = svgElement("g", {class:state});
            bridge.append(svgElement("circle", {cx:v.x,cy:ay,r:4.5,fill:"white"}),
              svgElement("path", {d:"M" + (v.x-5) + " " + ay + "h10"}));
            cross.append(bridge);
          }
          if (!label || x < lo || x > hi || Math.abs(y-ay) > 12) continue;
          const ticks = [...stops].sort((a,b) => a-b);
          let space = 0;
          for (let j = 1; j < ticks.length; j++) {
            if (ticks[j] - ticks[j-1] > space) {
              space = ticks[j] - ticks[j-1];
              center = (ticks[j] + ticks[j-1])/2;
            }
          }
        }
        if (label) {
          const lines = wrapLabel(label, 9);
          const text = svgElement("g", {class:"cm-edge-label " + state});
          path.caption = text;
          lines.forEach((line, i) => text.append(svgElement("text",
            {x:center, y:y + 4 + (i - (lines.length - 1) / 2) * 17}, line)));
          labels.append(text);
        }
      }
    }
    function finish(width, height) {
      annotate();
      svg.setAttribute("width", width);
      svg.setAttribute("height", height);
      svg.setAttribute("viewBox", "0 0 " + width + " " + height);
      const scale = button("原始大小", () => {
        const fitted = viewport.classList.toggle("cm-fit");
        scale.textContent = fitted ? "原始大小" : "适应宽度";
        scale.setAttribute("aria-pressed", String(fitted));
      }, "cm-link cm-fit-button");
      viewport.classList.add("cm-fit");
      scale.setAttribute("aria-pressed", "true");
      return {frame, scale, viewport, panel};
    }
    return {node, edge, finish};
  }

  // Short, linear workflows can keep the direct route and the shared exit
  // on opposite sides of the main path. Other graphs use the full rank layout.
  function compactFlow(order, links, wide) {
    if (order.length > 7 || links.some(e => e.data.back || Array.from(e.data.label || "").length > 4)
        || order.some(n => Array.from(n.label).length > (n.kind === "decision" ? 5 : 6))) return;
    const chain = order.filter(n => n.kind !== "end");
    const ends = order.filter(n => n.kind === "end");
    const finish = ends.find(n => n.incoming.length === 1 && n.incoming[0].from === chain.at(-1));
    if (!finish || ends.length > 2 || chain.length > 4) return;
    const side = ends.find(n => n !== finish);
    if (side && (side.incoming.length > 2 || Array.from(side.label).length > 4 ||
        side.incoming.some(e => Array.from(e.data.label || "").length > 3))) return;
    chain.push(finish);
    const next = chain.slice(1).map((n,i) => chain[i].outgoing.find(e => e.to === n));
    if (next.includes(undefined)) return;
    const shortcuts = links.filter(e => !next.includes(e) && e.to !== side);
    if (shortcuts.length > 1) return;

    const y = shortcuts.length ? 146 : 84;
    const x = shortcuts.length ? 140 : 102;
    let cursor = wide ? 18 : 12;
    for (const [i,n] of chain.entries()) {
      const decision = n.kind === "decision";
      n.w = decision ? (wide ? 172 : 152) : Math.max(112, 44 + Array.from(n.label).length * 16);
      n.h = decision ? 86 : 48;
      n.x = wide ? cursor + n.w / 2 : x;
      n.y = wide ? y : cursor + n.h / 2;
      const length = Array.from(next[i]?.data.label || "").length;
      cursor += (wide ? n.w : n.h) + (next[i] ? (wide ? Math.max(62, length * 16 + 40) : 48) : 0);
    }
    if (side) {
      // With two incoming edges, enter through opposite ports rather than
      // reusing the same arrowhead. The intermediate lane is always empty.
      const sources = side.incoming.map(e => e.from);
      const mean = key => sources.reduce((total, n) => total + n[key], 0) / sources.length;
      Object.assign(side, {x:wide ? mean("x") : x + 142, y:wide ? y + 146 : mean("y"), w:108, h:48});
    }
    for (const e of links) {
      const {from:a, to:b} = e;
      let points, anchor;
      if (next.includes(e)) {
        if (wide) {
          const left = a.x + a.w/2, right = b.x - b.w/2;
          points = [[left,y],[right,y]];
          anchor = [(left+right)/2, y-16];
        } else {
          const top = a.y + a.h/2, bottom = b.y - b.h/2;
          points = [[x,top],[x,bottom]];
          anchor = [x + 14 + Array.from(e.data.label || "").length * 7, (top+bottom)/2];
        }
      } else if (b === side) {
        if (wide) {
          points = [[a.x,y+a.h/2]];
          if (a.x === b.x) points.push([a.x,b.y-b.h/2]);
          else points.push([a.x,b.y],[b.x+Math.sign(a.x-b.x)*b.w/2,b.y]);
          anchor = [a.x+13+Array.from(e.data.label || "").length*7, y+84];
        } else {
          points = [[x+a.w/2,a.y]];
          if (a.y === b.y) points.push([b.x-b.w/2,a.y]);
          else points.push([b.x,a.y],[b.x,b.y+Math.sign(a.y-b.y)*b.h/2]);
          anchor = a.y === b.y ? [b.x,b.y-40] : [(points[0][0]+points[1][0])/2,a.y-15];
        }
      } else if (wide) {
        points = [[a.x,y-a.h/2],[a.x,36],[b.x,36],[b.x,y-b.h/2]];
        anchor = [(a.x+b.x)/2,36];
      } else {
        points = [[x-a.w/2,a.y],[16,a.y],[16,b.y],[x-b.w/2,b.y]];
        anchor = [44,(a.y+chain[chain.indexOf(a)+1].y)/2];
      }
      e.route = {points, anchor};
    }
    return wide ? {width:cursor+18, height:side ? side.y+52 : y+72}
      : {width:x+(side ? 204 : 102), height:cursor+14};
  }

  // Earliest possible row per node, with the first forward route on the spine.
  // Reserve gaps between rows for horizontal turns and between columns for
  // bypasses. Return edges use a separate outside lane and do not affect ranks.
  function workflowChart(workflow, snapshot, state, go, wide) {
    const graph = drawing(workflow.title, "cm-workflow-chart");
    const nodes = new Map(workflow.nodes.map(n => {
      const shape = measureNode(n.kind, n.label);
      const length = Math.max(...shape.lines.map(s => Array.from(s).length));
      if (n.kind !== "decision") shape.w = Math.max(132, Math.min(246, 16 * length + 42));
      else if (shape.lines.length === 1) shape.w = Math.max(164, Math.min(254, 20 * length + 42));
      return [n.id, {...shape, data:n, incoming:[], outgoing:[], rank:0, column:0}];
    }));
    const links = workflow.edges.map(data => {
      const from = nodes.get(data.from), to = nodes.get(data.to);
      const edge = {from, to, data, order:from.outgoing.length};
      if (!data.back) {
        from.outgoing.push(edge);
        to.incoming.push(edge);
      }
      return edge;
    });
    const order = [nodes.get(workflow.start)];
    for (const n of nodes.values()) n.pending = n.incoming.length;
    const rows = [];
    for (const node of order) {
      (rows[node.rank] ||= {items:[], tracks:[]}).items.push(node);
      for (const {to} of node.outgoing) {
        to.rank = Math.max(to.rank, node.rank + 1);
        if (--to.pending === 0) order.push(to);
      }
    }
    const columns = [];
    for (const row of rows) {
      for (const n of row.items) {
        n.parent = n.incoming.reduce((best, e) => !best || e.from.column < best.from.column ? e : best, null);
      }
      row.items.sort((a,b) => a.parent.from.column - b.parent.from.column || a.parent.order - b.parent.order);
      let next = 0;
      for (const n of row.items) {
        n.column = Math.max(next, n.parent?.from.column || 0);
        next = n.column + 1;
        const col = columns[n.column] ||= {lanes:[], width:144};
        col.width = Math.max(n.w, col.width);
      }
    }
    const returns = [];
    for (const e of links) {
      const {from, to, data} = e;
      const row = rows[from.rank];
      const height = data.label ? 11 + 17 * wrapLabel(data.label, 9).length : 14;
      if (data.back) {
        e.turn = {height};
        row.tracks.push(e.turn);
        e.lane = returns.length;
        returns.push(e);
      } else if (e.order === 1 && from.outgoing.length === 2 && row.items.at(-1) === from &&
          to.rank === from.rank + 1 && to.column === from.column + 1 &&
          data.label.length <= 7 && !columns[from.column].lanes.length) {
        e.side = true;
      } else if (to.rank === from.rank + 1 && from.column === to.column) {
        e.straight = true;
        if (data.label) columns[from.column].width = Math.max(columns[from.column].width,
          32 + Math.min(9, Array.from(data.label).length) * 26);
        row.gap = Math.max(row.gap || 0, height);
      } else {
        e.turn = {height};
        row.tracks.push(e.turn);
        if (to.rank > from.rank + 1) {
          const lanes = columns[to.column].lanes;
          e.lane = lanes.findIndex(last => last <= from.rank);
          if (e.lane < 0) e.lane = lanes.length;
          lanes[e.lane] = to.rank;
        }
      }
    }
    let width = 16;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      col.x = width + col.width / 2;
      col.bypass = width + col.width + 16;
      width += col.width + 16 * col.lanes.length + (i + 1 < columns.length || returns.length ? 36 : 0);
    }
    width += returns.length * 21 + 16;
    let height = 12;
    rows.forEach((row, i) => {
      const h = Math.max(...row.items.map(n => n.h));
      row.top = height;
      for (const n of row.items) {
        n.x = columns[n.column].x;
        n.y = height + h / 2;
      }
      height += h;
      if (row.tracks.length || i < rows.length - 1) {
        height += 6;
        for (const track of row.tracks) {
          track.y = height + track.height / 2;
          height += track.height;
        }
        row.labelY = height + (row.gap || 0) / 2;
        height += (row.gap || (row.tracks.length ? 0 : 12)) + 11;
      }
    });
    const compact = wide === undefined ? undefined : compactFlow(order, links, wide);
    function route(e) {
      const {from:a, to:b, data} = e;
      const row = rows[a.rank];
      const points = [[a.x, a.y + a.h/2]];
      let label = [a.x + 14 + Math.min(9, data.label?.length || 0) * 6.5, row.labelY];
      if (e.side) {
        points[0] = [a.x + a.w/2, a.y];
        points.push([b.x, a.y]);
        label = [(points[0][0] + b.x)/2, a.y - 12];
      } else if (data.back) {
        const x = width - 18 - e.lane * 21;
        // The top gutter of the destination rank stays clear of all nodes.
        const y = rows[b.rank].top - 10;
        points.push([a.x, e.turn.y], [x, e.turn.y], [x, y], [b.x, y]);
        label = [(a.x + x)/2, e.turn.y];
      } else if (!e.straight) {
        const x = e.lane === undefined ? b.x : columns[b.column].bypass + e.lane * 16;
        points.push([a.x, e.turn.y], [x, e.turn.y]);
        label = [(a.x + x)/2, e.turn.y];
        if (e.lane !== undefined) {
          const y = rows[b.rank].top - 10;
          points.push([x, y], [b.x, y]);
        }
      }
      points.push([b.x, b.y - b.h/2]);
      return {points, anchor:label};
    }
    for (const e of links) {
      const {from:a, to:b, data} = e;
      const {points,anchor} = e.route || route(e);
      const group = graph.edge(points, data.label, anchor, data.back ? "cm-back" : "");
      group.dataset.from = data.from;
      group.dataset.to = data.to;
      group.setAttribute("aria-label", [a.label, data.label, b.label].filter(Boolean).join(" → "));
    }

    const rendered = new Map();
    let chart;
    for (const n of rows.flatMap(r => r.items)) {
      const d = n.data;
      const target = snapshot.project.workflows.find(w => w.id === d.workflow);
      function origin() {
        return {...state, node:d.id, left:chart.viewport.scrollLeft, fitted:chart.viewport.classList.contains("cm-fit"),
          top:rendered.get(d.id).getBoundingClientRect().top};
      }
      function details() {
        const routes = wide === undefined ? [] : links.filter(e => e.from === n);
        return [el("strong", "", d.label), d.detail && el("p", "", d.detail),
          routes.length ? box("cm-branches", routes.map(({data, to}) =>
            button([el("span", "", data.label || "继续"), " → " + to.label], () => {
              const next = rendered.get(to.data.id);
              next.dispatchEvent(new Event("click"));
              next.focus({preventScroll:true});
              next.scrollIntoView?.({block:"nearest", inline:"nearest"});
            }, "cm-branch"))) : null,
          box("cm-actions", (d.rules || []).map(id => {
            const link = button(snapshot.rules[id].name + " →", () => go("rule", {id, origin:origin()}), "cm-link cm-rule-link");
            link.dataset.rule = id;
            return link;
          }), target && button(target.title + " ↗", () => go("overview", {workflow:target.id, origin:origin()}), "cm-link cm-workflow-link"))];
      }
      const group = graph.node(n, d.tone || (d.kind === "decision" ? "info" : "neutral"), details);
      group.dataset.node = d.id;
      if (d.rules?.length || target) {
        group.classList.add("cm-linked");
        group.append(svgElement("text", {class:"cm-node-link", x:n.kind === "decision" ? n.w/2 - 8 : n.w/2 - 14,
          y:n.kind === "decision" ? -13 : 5}, "↗"));
      }
      rendered.set(d.id, group);
    }
    chart = compact ? graph.finish(compact.width, compact.height) : graph.finish(width, height + 12);
    if (compact) chart.frame.dataset.orientation = wide ? "horizontal" : "vertical";
    if (wide !== undefined) {
      chart.frame.append(chart.panel);
      chart.frame.addEventListener("keydown", event => {
        if (event.key === "Escape" && chart.panel.contains(event.target)) chart.panel.lastElementChild?.click();
      });
    }
    if (state.node && rendered.has(state.node)) {
      const node = rendered.get(state.node);
      node.dispatchEvent(new Event("click"));
      chart.restore = () => {
        if (!state.fitted) chart.scale.click();
        chart.viewport.scrollLeft = state.left;
        node.focus({preventScroll:true});
        const delta = node.getBoundingClientRect().top - state.top;
        if (delta) global.scrollBy?.(0, delta);
      };
    }
    return chart;
  }

  function workflowView(snapshot, go, state, restore, layout) {
    const {workflows, modules} = snapshot.project;
    const active = workflows.find(w => w.id === state.workflow) || workflows[0];
    const module = modules.find(m => m.id === active.module);
    const context = {...state, workflow:active.id};
    let wide = layout?.wide;
    let chart = workflowChart(active, snapshot, context, go, wide);
    if (chart.restore) restore(chart.restore);
    const tabs = box("cm-workflow-tabs", workflows.map(w => {
      const link = button(w.title, () => go("overview", {workflow:w.id}), "cm-workflow-tab", w === active);
      link.dataset.workflow = w.id;
      return link;
    }));
    const panel = box("cm-workflow", state.origin && returnLink(snapshot, state.origin, go),
      layout ? null : title("业务链路"), layout && workflows.length === 1 ? null : tabs,
      box("cm-legend", layout ? title(active.title) : el("strong", "", active.title), pill(module.name), chart.scale),
      layout ? note("选择节点查看流向和说明，带 ↗ 的节点可打开关联规则或流程。") : null,
      chart.frame);
    panel.dataset.workflow = active.id;
    if (chart.frame.dataset.orientation) layout.observe(isWide => {
      if (wide === isWide) return;
      wide = isWide;
      const focus = panel.ownerDocument.activeElement;
      const selected = chart.frame.querySelector(".cm-node[aria-pressed]");
      const updated = workflowChart(active, snapshot, {...context, node:selected?.dataset.node}, go, wide);
      if (!chart.viewport.classList.contains("cm-fit")) updated.scale.click();
      const inChart = chart.frame.contains(focus);
      chart.frame.replaceWith(updated.frame);
      chart.scale.replaceWith(updated.scale);
      if (focus === chart.scale) updated.scale.focus({preventScroll:true});
      if (inChart) (updated.frame.querySelector(".cm-node[aria-pressed]") || updated.viewport).focus({preventScroll:true});
      chart = updated;
    });
    return panel;
  }

  function returnLink(snapshot, origin, go) {
    const parent = snapshot.project.workflows.find(w => w.id === origin.workflow);
    return button("← 返回" + parent.title, () => go("overview", origin), "cm-link cm-return");
  }

  // Ordered rules have a more compact layout than arbitrary workflow graphs:
  // a vertical spine and a shared side exit for consecutive identical outputs.
  function ruleChart(rule, all, visible, fields, hit, invalid, inputs) {
    const graph = drawing(rule.name, "cm-rule-chart");
    const known = hit >= 0;
    const active = yes => yes ? "is-active" : "";
    const left = 146, right = 488, join = 349;
    const caption = fields.map(([, spec]) => spec.label).join(" · ") || "输入";
    const entry = {...measureNode("start", caption), x:left};
    entry.y = 14 + entry.h/2;
    graph.node(entry, "info", () => [el("strong", "", "输入"), list(fields.map(([,s]) => s.label + " · " + E.domain(s)))], caption);
    const bad = {...measureNode("end", "未求值 · 输入无效"), x:right, y:entry.y};
    graph.node(bad, "warning").classList.toggle("is-active", invalid);
    graph.edge([[left+entry.w/2, entry.y], [right-bad.w/2, bad.y]], "无效", [317, entry.y-12], active(invalid));
    let bottom = entry.y + entry.h/2;
    let preceding = -1, previous;
    const resultGroups = [];
    function result(branch) {
      const keys = Object.keys(rule.outputs);
      const values = keys.map(k => E.resolve(rule, branch.result[k]));
      const parts = keys.map((k,i) => E.label(rule.outputs[k], values[i]));
      const brief = parts.map(v => Array.from(v).length > 34 ? Array.from(v).slice(0,30).join("") + "…" : v);
      return {key:JSON.stringify(values), label:brief.join(" · ")};
    }
    for (const i of visible) {
      const b = all[i];
      const test = b.when && expression(rule, b.when, null).textContent;
      const output = result(b);
      const label = test && wrapLabel(test,10).length > 3 ? b.label : test;
      const check = b.when ? measureNode("decision", label)
        : measureNode("end", "默认 · " + output.label);
      const target = measureNode("step", output.label);
      const h = b.when ? Math.max(check.h, target.h) : check.h;
      const y = bottom + 38 + h/2;
      Object.assign(check, {x:left, y});
      const full = b.when ? E.condition(rule,b.when) : "其余有效输入";
      const info = () => [el("strong", "", (i + 1) + " · " + b.label),
        b.when ? expression(rule,b.when,known && i <= hit ? E.traceCondition(rule,b.when,inputs) : null) : full,
        el("p", "", E.branchResult(rule,b))];
      const node = graph.node(check, b.when ? "info" : "success", info, full + " → " + E.branchResult(rule,b));
      node.dataset.branch = b.id;
      node.dataset.state = !known ? (invalid ? "skipped" : "idle") : i === hit ? "hit" : i < hit ? "miss" : "skipped";
      const gap = i - preceding - 1;
      const text = (previous ? "否" : "有效") + (gap ? " · 略 " + gap + " 项" : "");
      const down = graph.edge([[left, previous ? previous.y+previous.h/2 : bottom], [left, y-check.h/2]],
        text, [left + (gap ? 61 : 26), bottom + 19], active(known && i <= hit));
      down.dataset.to = b.id;
      if (previous) down.dataset.from = all[preceding].id;
      if (b.when) {
        let group = resultGroups.at(-1);
        if (!group || group.key !== output.key || gap) {
          group = {key:output.key, target, exits:[]};
          resultGroups.push(group);
        }
        group.exits.push({i, b, y, info});
      }
      previous = check;
      preceding = i;
      bottom = y + h/2;
    }
    for (const {target, exits} of resultGroups) {
      target.x = right;
      target.y = (exits[0].y + exits.at(-1).y)/2;
      const chosen = exits.find(p => p.i === hit);
      const info = exits.length === 1 || chosen ? (chosen || exits[0]).info : () => [
        el("strong", "", E.branchResult(rule, exits[0].b)),
        list(exits.map(p => (p.i + 1) + " · " + E.condition(rule, p.b.when)))];
      const group = graph.node(target, "success", info, E.branchResult(rule, (chosen || exits[0]).b));
      group.classList.toggle("is-active", !!chosen);
      group.dataset.results = exits.map(e => e.b.id).join(" ");
      for (const p of exits) {
        const points = [[left+127,p.y]];
        if (p.y !== target.y) points.push([join,p.y],[join,target.y]);
        points.push([right-target.w/2,target.y]);
        const edge = graph.edge(points, "是", [308, p.y-12], active(hit === p.i));
        edge.dataset.from = p.b.id;
        edge.dataset.result = p.b.id;
      }
    }
    return graph.finish(616, bottom + 14);
  }

  function overview(snapshot, go, state, restore, layout) {
    const {project, states} = snapshot;
    const questions = project.modules.flatMap(m => m.questions);
    const all = Object.values(states);
    const count = fn => all.filter(fn).length;
    const metrics = [
      ["收录规则", all.length, "含补录 " + count(s => s.backfill) + " 条"],
      ["已关联问题", questions.length ? questions.filter(q => q.rule).length + " / " + questions.length : "范围未知", "仅限已识别问题"],
      ["技术待复核", count(s => s.technical === "needs_review"), "按规则计数"],
      ["业务未确认", count(s => s.business !== "confirmed"), "含状态未知 " + count(s => s.business === "unknown") + " 条"]
    ];
    const modules = project.modules.map(m => {
      const link = button([el("strong", "", m.name), pill(scope(m)), el("span", "cm-arrow", "→")],
        () => go("catalog", {module: m.id}), "cm-module");
      return box("cm-module-line", link, note(m.summary));
    });
    const steps = project.flow.map((step, index) => el("li", "",
      el("span", "cm-seq", String(index + 1)), el("strong", "", compact(step, 42)),
      index + 1 < project.flow.length ? arrow("right") : null));
    const main = el("ol", "cm-steps", steps);
    const workflow = project.workflows?.length && workflowView(snapshot, go, state, restore, layout);
    const summary = more("整体业务流程", main);
    return box("cm-overview", workflow
      ? (layout ? [workflow, summary] : [summary, workflow])
      : [title("业务流程"), main],
      more("项目总览", el("p", "cm-intro", project.overview)),
      section("模块与问题", modules),
      more("收录与核对状态", box("cm-stats", metrics.map(([name, value, hint]) =>
        box("", el("span", "", name), el("strong", "", String(value)), note(hint))))),
      more("易混淆概念", list(project.concepts)),
      more("技术结构与数据关系", section("技术结构", list(project.structure)), section("数据关系", list(project.relationships))));
  }

  function catalog(snapshot, moduleId, go, embedded) {
    const {project, rules, states} = snapshot;
    const m = project.modules.find(item => item.id === moduleId);
    const rows = m ? m.questions : Object.keys(rules).map(rule => ({rule, question: rules[rule].name}));
    const search = el("input");
    search.type = "search";
    search.placeholder = "按问题、规则名或标识检索";
    search.setAttribute("aria-label", "搜索规则");
    const output = box("");
    function filter() {
      const query = search.value.trim().toLowerCase();
      const matches = rows.filter(q => [q.question, q.rule, q.rule && rules[q.rule].name]
        .some(value => value && value.toLowerCase().includes(query)));
      output.replaceChildren(...matches.map(q => {
        if (!q.rule) return box("cm-row", q.question, pill("未关联规则，判断结果未知", "cm-attn"));
        const rule = rules[q.rule];
        return button([box("", el("strong", "", q.question), note(rule.id)),
          stateTags(states[q.rule]), el("span", "cm-arrow", "→")],
          () => go("rule", {id: q.rule, module: moduleId}), "cm-row");
      }));
      if (!matches.length) output.append(note(rows.length ? "没有匹配项，请调整搜索词。" :
        m ? "尚无已识别问题清单，范围未知。" : "本版尚未收录规则。"));
    }
    search.addEventListener("input", filter);
    filter();
    const filters = embedded && project.modules.length
      ? box("cm-catalog-filters", select("业务模块", [null, ...project.modules],
        item => item ? item.name : "全部模块", m || null,
        item => go("catalog", {module: item?.id})), box("cm-search", search))
      : box("cm-search", search);
    const flows = (project.workflows || []).filter(w => m && w.module === m.id);
    return box("", title(m ? m.name : "全部规则"), m ? note(m.summary + " · " + scope(m)) : null,
      flows.map(w => button("查看链路 · " + w.title, () => go("overview", {workflow:w.id}), "cm-link cm-workflow-link")),
      filters, output);
  }

  // Diagram geometry is CSS grid plus local SVG paths. No measurements, URLs,
  // generated IDs or unsafe HTML; tall nodes expand without breaking the edges.
  function arrow(direction) {
    const down = direction === "down";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", down ? "0 0 12 28" : "0 0 64 12");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", down ? "M6 0V26M1 20L6 26L11 20" : "M0 6H62M55 1L62 6L55 11");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.7");
    path.setAttribute("fill", "none");
    svg.append(path);
    return svg;
  }

  function edge(text, vertical, active) {
    return box((vertical ? "cm-next" : "cm-edge") + (active ? " is-active" : ""),
      arrow(vertical ? "down" : "right"), el("span", "", text));
  }

  function compact(text, limit) {
    if (text.length <= limit) return text;
    const lead = Array.from(text).slice(0, limit).join("");
    return more(lead + "…", el("p", "", text));
  }

  function valuesFor(spec) {
    const options = spec.type === "boolean" ? [true, false] : Object.keys(spec.values);
    if (spec.nullable) options.push(null);
    return options;
  }

  // Three-valued projection for a selected category. Missing operands remain
  // unknown, including under NOT. Never infer numeric inputs or reorder paths.
  function projected(rule, expr, fixed) {
    if (expr.not) {
      const child = projected(rule, expr.not, fixed);
      return child === null ? null : !child;
    }
    if (expr.all || expr.any) {
      const values = (expr.all || expr.any).map(item => projected(rule, item, fixed));
      const deciding = Boolean(expr.any);
      if (values.includes(deciding)) return deciding;
      return values.includes(null) ? null : !deciding;
    }
    if (!own(fixed, expr.input)) return null;
    const equal = fixed[expr.input] === E.resolve(rule, expr.value);
    return expr.op === "eq" ? equal : !equal;
  }

  function expression(rule, expr, trace) {
    const node = el("span", "cm-expression");
    if (trace) {
      const state = trace.matched === null ? "skipped" : trace.matched ? "hit" : "miss";
      node.dataset.state = state;
      node.title = {hit: "成立", miss: "不成立", skipped: "短路，未求值"}[state];
    }
    if (expr.not) node.append("非 (", expression(rule, expr.not, trace?.children[0]), ")");
    else if (expr.all || expr.any) {
      (expr.all || expr.any).forEach((child, i) => {
        if (i) node.append(el("b", "cm-op", expr.all ? "且" : "或"));
        const grouped = Boolean(child.all || child.any);
        if (grouped) node.append("(");
        node.append(expression(rule, child, trace?.children[i]));
        if (grouped) node.append(")");
      });
    } else {
      const spec = rule.inputs[expr.input];
      const op = {eq: "=", ne: "≠", lt: "<", lte: "≤", gt: ">", gte: "≥"}[expr.op];
      node.classList.add("cm-leaf");
      node.append(spec.label, " " + op + " ", el("strong", "", E.label(spec, E.resolve(rule, expr.value))));
      if (trace) node.append(el("small", "cm-verdict", trace.matched === null ? "未算" : trace.matched ? "✓" : "✕"));
    }
    return node;
  }

  // Format cuts in the rule's textual units. The actual cells retain inclusive
  // integer bounds, including open limits displaced by exactly one raw unit.
  function bandLabel(spec, segment, thresholds) {
    const {lo, hi} = segment;
    const value = n => E.label(spec, n);
    if (lo === hi) return "= " + value(lo);
    const left = lo === -Number.MAX_SAFE_INTEGER ? null
      : !thresholds.has(lo) && thresholds.has(lo - 1) ? [value(lo - 1), "<"] : [value(lo), "≤"];
    const right = hi === Number.MAX_SAFE_INTEGER ? null
      : !thresholds.has(hi) && thresholds.has(hi + 1) ? ["<", value(hi + 1)] : ["≤", value(hi)];
    if (left && right) return [...left, "x", ...right].join(" ");
    if (right) return right.join(" ");
    if (left) return (left[1] === "<" ? "> " : "≥ ") + left[0];
    return "全部有效数值";
  }

  function bands(rule, values, decision, branchMap) {
    const charts = box("cm-intervals");
    if (decision?.status === "unknown") return charts;
    for (const axis of E.intervals(rule, values)) {
      const {key, segments, nullBranch} = axis;
      if (segments.some(part => part.branch === null) || segments.length < 2) continue;
      const spec = rule.inputs[key];
      const cuts = new Set(axis.thresholds);
      const current = decision ? values[key] : undefined;
      const cells = box("cm-bands");
      const parts = nullBranch === null ? segments : [...segments, {branch: nullBranch}];
      const activeIndex = parts.findIndex(({lo, hi}) => lo === undefined
        ? current === null : Number.isSafeInteger(current) && lo <= current && current <= hi);
      const all = parts.map((part, i) => {
        const branch = branchMap.get(part.branch);
        const isNull = part.lo === undefined;
        const range = isNull ? E.label(spec, null) : bandLabel(spec, part, cuts);
        const cell = box(isNull ? "cm-null" : "cm-interval",
          el("strong", "", range), resultValues(rule, branch));
        cell.dataset.branch = part.branch;
        cell.title = branch.label + " · " + E.branchResult(rule, branch);
        if (!isNull) {
          cell.dataset.low = String(part.lo);
          cell.dataset.high = String(part.hi);
        }
        if (activeIndex === i) {
          cell.classList.add("is-active");
          cell.setAttribute("aria-current", "true");
          cell.prepend(el("b", "cm-marker", "▼ " + E.label(spec, current)));
        }
        return cell;
      });
      const legend = box("cm-legend", el("strong", "", spec.label + " · 区间"),
        el("small", "", "按分界排列，非等距刻度"));
      if (parts.length > 6) {
        const start = Math.min(Math.max(0, activeIndex - 2), parts.length - 5);
        let full = false;
        const toggle = button("", () => { full = !full; update(); }, "cm-link");
        function update() {
          all.forEach((cell, i) => { cell.hidden = !full && (i < start || i >= start + 5); });
          toggle.textContent = full ? "收起区间" : "第 " + (start + 1) + "–" + (start + 5) + " 段 · 展开全部 " + parts.length + " 段";
        }
        legend.append(toggle);
        update();
      }
      cells.append(...all);
      charts.append(legend, cells);
    }
    return charts;
  }

  // For a single discrete decision axis the complete mapping can be calculated
  // without guesses. Each route follows the same ordered, first-match walk.
  function routeMap(rule, key, spec, fixed, pick, interactive) {
    const options = valuesFor(spec);
    const groups = new Map();
    for (const value of options) {
      const target = rule.branches.find(b => projected(rule, b.when, {[key]: value})) || rule.default;
      if (!groups.has(target)) groups.set(target, []);
      groups.get(target).push(value);
    }
    if (groups.size < 2 || groups.size > 12) return null;
    const grid = box("cm-routes");
    for (const [target, values] of groups) {
      const labels = values.map(value => E.label(spec, value));
      const selected = values.includes(fixed[key]);
      const result = resultValues(rule, target, {full: true});
      const label = labels.length > 3 ? labels[0] + " 等 " + labels.length + " 项" : labels.join("、");
      const route = button([el("span", "", label), arrow("right"), result],
        () => pick(selected ? fixed[key] : values[0]), "cm-route", selected);
      route.dataset.branch = target.id;
      route.title = labels.join("、") + " → " + E.branchResult(rule, target);
      route.setAttribute("aria-label", route.title);
      grid.append(route);
    }
    return box("cm-routing", box("cm-legend", el("strong", "", "分流图"),
      el("small", "", interactive ? "选择路径试算" : "选择路径查看判断")), grid);
  }

  // Keep output positions stable across branches, even when JSON keys are
  // reordered. Fold only an individual long value, never the following fields.
  function resultValues(rule, branch, {full = false, names = false} = {}) {
    const result = el("span", "cm-values");
    Object.entries(rule.outputs).forEach(([key, spec], i) => {
      const text = E.label(spec, E.resolve(rule, branch.result[key]));
      if (i) result.append(names ? "，" : " · ");
      if (names) result.append(spec.label + "：");
      result.append(full ? text : compact(text, 44));
    });
    result.title = E.branchResult(rule, branch);
    return result;
  }

  function diagram(rule, {interactive = false, baseline = null, initial = {}} = {}) {
    const graph = box("cm-diagram");
    const all = branches(rule);
    const byId = new Map(all.map(branch => [branch.id, branch]));
    const used = new Set();
    function visit(expr) {
      if (expr.not) visit(expr.not);
      else if (expr.all || expr.any) (expr.all || expr.any).forEach(visit);
      else used.add(expr.input);
    }
    rule.branches.forEach(branch => visit(branch.when));
    const fields = Object.entries(rule.inputs);
    const discrete = fields.filter(([key, spec]) => used.has(key) && ["enum", "boolean"].includes(spec.type));
    const routing = used.size === 1 && discrete.length === 1 && all.length > 5;
    const scoped = !interactive && (all.length > 5 || discrete.length && used.size > discrete.length);
    const controls = box(interactive ? "cm-controls" : "cm-scope");
    const answer = box("cm-live");
    answer.setAttribute("aria-live", "polite");
    const stage = box("cm-stage");
    const readers = [];
    const fixed = Object.create(null);
    let expanded = false;
    let inputs = {}, decision;

    if (interactive) {
      for (const [key, spec] of fields) {
        const control = field(spec, spec.label, own(initial, key) ? initial[key] : undefined);
        readers.push([key, control]);
        controls.append(control.container);
      }
      controls.addEventListener("input", calculate);
      controls.addEventListener("change", calculate);
    } else if (scoped && discrete.length) {
      controls.append(el("strong", "", "聚焦"));
      for (const [key, spec] of discrete) {
        const options = valuesFor(spec);
        fixed[key] = own(initial, key) ? initial[key] : options[0];
        initial[key] = fixed[key];
        controls.append(select(spec.label, options, value => E.label(spec, value), fixed[key], value => {
          initial[key] = fixed[key] = value;
          expanded = false;
          draw();
        }));
      }
    }

    function calculate() {
      inputs = Object.fromEntries(readers.map(([key, f]) => [key, f.value()]));
      for (const [key, f] of readers) {
        const node = f.container.querySelector("input");
        initial[key] = node ? node.value : inputs[key];
      }
      for (const [key] of discrete) fixed[key] = inputs[key];
      decision = E.evaluate(rule, inputs);
      answer.replaceChildren();
      if (decision.status === "known") {
        if (baseline) answer.append(note("已登记结果 · " + E.result(baseline, E.evaluate(baseline, inputs))));
        answer.append(el("strong", "cm-answer", (baseline ? "模拟结果" : "试算结果") + " · ",
          resultValues(rule, byId.get(decision.branch), {names: true})),
          note(E.inputs(rule, inputs)));
      } else {
        answer.append(warning("请补全或修正输入，本次未求值。"));
      }
      draw();
    }

    function draw() {
      const known = decision?.status === "known";
      const invalid = decision?.status === "unknown";
      graph.dataset.state = decision?.status || "idle";
      const hit = known ? decision.path.length - 1 : -1;
      const visited = known ? decision.path.length : 0;
      const indices = [];
      let stop = false;
      for (const [i, branch] of all.entries()) {
        if (stop) break;
        const possible = branch.when ? projected(rule, branch.when, fixed) : true;
        if (possible !== false) indices.push(i);
        stop = possible === true;
      }
      const filter = scoped || (interactive && all.length > 5);
      const candidates = filter ? indices : all.map((_, i) => i);
      const center = Math.max(0, candidates.indexOf(hit));
      const start = Math.min(Math.max(center - 2, 0), Math.max(0, candidates.length - 4));
      const keep = new Set(candidates.length <= 5 ? candidates : [...candidates.slice(start, start + 4), candidates.at(-1)]);
      if (hit >= 0) keep.add(hit);
      const visible = expanded ? all.map((_, i) => i) : [...keep].sort((a, b) => a - b);
      const first = visible[0];
      const tools = box("cm-legend", el("strong", "", "判断流程"),
        el("small", "", known ? "命中第 " + (hit + 1) + " 项，后续跳过" : "按序判断 · 首次命中即返回"));
      if (keep.size < all.length) {
        const toggle = button(expanded ? "收起分支" : "展开全部 " + all.length + " 项", () => {
          expanded = !expanded;
          draw();
          stage.querySelector(".cm-expand")?.focus({preventScroll: true});
        }, "cm-link cm-expand");
        toggle.setAttribute("aria-expanded", String(expanded));
        tools.append(toggle);
      }
      const gate = box("cm-gate", box("cm-inputs", el("strong", "", "输入"),
        fields.map(([, spec]) => pill(spec.label))),
        edge("无效", false, invalid),
        box("cm-invalid" + (invalid ? " is-active" : ""), "缺失或无效 → 未知"),
        edge(first ? "有效 · 略 " + first + " 项" : "有效", true, known));
      const flow = el("ol", "cm-flow");
      flow.setAttribute("aria-label", "按优先级排列的分支");
      all.forEach((branch, i) => {
        const pos = visible.indexOf(i);
        const state = !interactive ? "idle" : i === hit ? "hit" : i < visited ? "miss" : "skipped";
        const row = el("li", "");
        row.dataset.branch = branch.id;
        row.dataset.state = state;
        row.value = i + 1;
        row.hidden = pos < 0;
        if (!row.hidden) {
          const trace = i < visited && branch.when ? E.traceCondition(rule, branch.when, inputs) : null;
          const check = box("cm-check", el("span", "cm-seq", String(i + 1)));
          if (branch.when) {
            check.title = E.condition(rule, branch.when);
            const expr = expression(rule, branch.when, trace);
            const long = expr.textContent.length > 64 || expr.querySelectorAll(".cm-leaf").length > 3;
            check.append(long ? more(branch.label + " · 查看条件", expr) : expr);
          } else check.append(el("strong", "", "默认返回 · 其余有效输入"));
          const outcome = box("cm-outcome" + (state === "hit" ? " is-active" : ""),
            el("small", "", compact(branch.label, 28)), resultValues(rule, branch, {names: true}));
          row.append(check, edge(branch.when ? "命中" : "返回", false, state === "hit"), outcome);
          const next = visible[pos + 1];
          if (next !== undefined) {
            const gap = next - i - 1;
            const label = gap ? "未命中 · 略 " + gap + " 项" : "未命中";
            row.append(edge(label, true, state === "miss"));
          }
        }
        flow.append(row);
      });
      stage.replaceChildren();
      if (routing) {
        const [key, spec] = discrete[0];
        const routes = routeMap(rule, key, spec, fixed, value => {
          const picker = interactive ? readers.find(([id]) => id === key)[1].container : controls;
          const selectNode = picker.querySelector("select");
          selectNode.selectedIndex = valuesFor(spec).indexOf(value);
          selectNode.dispatchEvent(new Event("change", {bubbles: true}));
        }, interactive);
        if (routes) stage.append(routes);
      }
      const chart = ruleChart(rule, all, visible, fields, hit, invalid, inputs);
      tools.append(chart.scale);
      stage.append(bands(rule, interactive ? inputs : fixed, decision, byId), tools, chart.frame,
        more("逐项条件与完整结果", gate, flow));
    }
    graph.append(controls, answer, stage);
    const exceptions = rule.notes.exceptions;
    if (exceptions.length) {
      const short = exceptions.length === 1 && exceptions[0].length <= 36;
      graph.append(box("cm-caution", short
        ? [el("strong", "", "例外"), el("span", "", exceptions[0])]
        : more("例外（" + exceptions.length + "）", list(exceptions))));
    }
    if (interactive) calculate();
    else draw();
    return graph;
  }

  function definition(snapshot, rule, go) {
    const {notes, parameters} = rule;
    const labels = E.parameterLabels(rule);
    const incoming = Object.values(snapshot.rules).filter(r => r.notes.references.includes(rule.id)).map(r => r.id);
    const links = (ids, verb) => ids.map(id => button(verb + " · " + snapshot.rules[id].name,
      () => go("rule", {id}), "cm-link"));
    const decisionTable = more("完整决策表");
    decisionTable.addEventListener("toggle", () => {
      if (!decisionTable.open || decisionTable.querySelector("table")) return;
      const prior = [];
      const rows = branches(rule).map((branch, index) => {
        const condition = branch.when ? E.condition(rule, branch.when) : "其余有效输入";
        const name = (index + 1) + ". " + branch.label + (branch.when ? "" : " · 默认");
        const effective = box("", condition, prior.length ? more("还须前 " + prior.length + " 项均未命中", list(prior)) : null);
        if (branch.when) prior.push(condition);
        return [box("", el("strong", "", name), note(branch.id)), effective, E.branchResult(rule, branch)];
      });
      decisionTable.append(table(["路径", "有效条件", "返回结果"], rows));
    });
    return box("cm-reference",
      notes.references.length || incoming.length ? box("cm-actions", ...links(notes.references, "引用"), ...links(incoming, "被引用")) : null,
      decisionTable,
      more("说明与依据", el("p", "", notes.description), list(notes.sources),
        Object.keys(parameters).length ? table(["参数", "取值", "来源"],
          Object.entries(parameters).map(([id, spec]) => [spec.label, labels[id], spec.source])) : null),
      more("版本与输入范围", note(rule.id + " · 规则版本 " + rule.version),
        table(["输入", "取值范围"], Object.values(rule.inputs).map(spec => [spec.label, E.domain(spec)]))));
  }

  function field(spec, name, initial) {
    let container, read;
    if (spec.type === "boolean" || spec.type === "enum") {
      const values = valuesFor(spec);
      container = select(name, values, v => E.label(spec, v), initial);
      const node = container.querySelector("select");
      read = () => values[node.selectedIndex];
    } else {
      const node = el("input");
      node.type = "text";
      node.autocomplete = "off";
      node.inputMode = spec.decimal_places ? "decimal" : "text";
      node.placeholder = spec.decimal_places ? "最多 " + spec.decimal_places + " 位小数" : "整数";
      if (spec.type === "duration") node.placeholder += " · " + E.label(spec, 1).slice(2);
      if (spec.nullable) node.placeholder += "，留空表示" + E.label(spec, null);
      node.value = initial == null ? "" : String(initial);
      node.setAttribute("aria-label", name);
      node.title = E.domain(spec);
      container = el("label", "cm-field", el("span", "", name), node);
      read = () => E.parseNumber(spec, node.value);
    }
    const error = el("small", "cm-error");
    container.append(error);
    return {container, value() {
      error.textContent = "";
      try { return read(); }
      catch (err) { error.textContent = err.message; return undefined; }
    }};
  }

  function path(rule, decision) {
    if (decision.status !== "known") return note("命中路径未知");
    const all = branches(rule);
    const visited = decision.path.map((step, i) => {
      const b = all[i];
      return el("li", "", pill(step.matched ? "命中" : "未命中", step.matched ? "cm-good" : ""),
        box("", el("strong", "", b.label), note(b.when ? E.condition(rule, b.when) : "默认返回")));
    });
    const skipped = all.slice(visited.length).map(b => b.label);
    return box("", el("ol", "cm-path", visited), skipped.length ? note("首次命中返回，跳过：" + skipped.join("、")) : null);
  }

  function trial(rule, baseline, initial) {
    return diagram(rule, {interactive: true, baseline, initial});
  }

  function difference(before, after, row) {
    if (row.kind !== "changed") return impact[row.kind];
    const changes = [];
    for (const [id, spec] of Object.entries(after.outputs)) {
      const a = row.before.result[id], b = row.after.result[id];
      if (a === b || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)) continue;
      const delta = Math.abs(a - b);
      if (Number.isSafeInteger(delta)) changes.push(spec.label + (a < b ? "增加 " : "减少 ") + E.label(spec, delta));
    }
    return changes.join("，") || impact.changed;
  }

  function reportView(before, after, report, labels = ["起点", "终点"]) {
    const root = box("cm-report", pill(coverage[report.coverage], report.coverage === "complete" ? "cm-good" : "cm-attn"),
      report.reasons.map(note));
    if (!report.rows.length) return root;
    const counts = Object.entries(report.counts).filter(([, n]) => n).map(([k, n]) => impact[k] + " " + n + " 组");
    root.append(el("p", "", "已分析 " + report.rows.length + " 组输入 · " + counts.join(" · ")));
    const affected = report.rows.filter(row => row.kind !== "unchanged");
    const listView = box("");
    const paths = box("");
    const selectRow = row => {
      const versions = [[before, row.before], [after, row.after]];
      paths.replaceChildren(section("命中路径", note(E.comparisonInputs(before, after, row)),
        box("cm-grid", versions.map(([rule, result], i) =>
          box("cm-result", pill(labels[i]), el("p", "", E.result(rule, result)), path(rule, result))))));
    };
    function show(rows, page = 0) {
      const start = page * 12;
      const visible = rows.slice(start, start + 12);
      const actions = box("cm-actions");
      if (affected.length && affected.length !== report.rows.length) {
        actions.append(button(rows === affected ? "显示全部输入" : "只看变化和未知",
          () => show(rows === affected ? report.rows : affected)));
      }
      if (rows.length > 12) {
        if (page) actions.append(button("上一页", () => show(rows, page - 1)));
        actions.append(note((start + 1) + "–" + (start + visible.length) + " / " + rows.length));
        if (start + 12 < rows.length) actions.append(button("下一页", () => show(rows, page + 1)));
      }
      listView.replaceChildren(actions, table(["输入 · 选择查看路径", labels[0] + "结果", labels[1] + "结果", "影响"],
        visible.map(row => [button(E.comparisonInputs(before, after, row), () => selectRow(row), "cm-link"),
          E.result(before, row.before), E.result(after, row.after), difference(before, after, row)])));
      selectRow(visible[0]);
    }
    show(affected.length ? affected : report.rows);
    root.append(listView, paths);
    return root;
  }

  function comparison(versions, from, to, focus) {
    const root = box("", title("版本比较"), note("按项目记录顺序比较，实际部署需另行核实。"));
    if (versions.length < 2) {
      root.append(note("只有一个版本，暂无可比较的版本。"));
      return root;
    }
    const selectors = box("cm-grid"), output = box("");
    root.append(selectors, output);
    function update() {
      selectors.replaceChildren(
        select("比较起点", versions, v => v.name, from, v => {
          if (v === to) to = from;
          from = v;
          update();
        }),
        select("比较终点", versions, v => v.name, to, v => {
          if (v === from) from = to;
          to = v;
          update();
        }));
      const before = from.data, after = to.data;
      const entries = E.compareVersions(before, after).rules;
      output.replaceChildren(el("p", "cm-intro", from.name + " → " + to.name));
      if (!entries.length) {
        output.append(note("两版均未收录规则。"));
        return;
      }
      const choices = {...before.rules, ...after.rules};
      const detail = box("");
      const selectEntry = entry => {
        focus = entry.rule;
        detail.replaceChildren(section(choices[focus].name, pill(change[entry.kind])));
        if (!entry.report) {
          const missing = own(before.rules, focus) ? to : from;
          detail.append(note(missing.name + " 未收录这条规则，无法判断两版结果差异。"));
        } else {
          detail.append(reportView(before.rules[focus], after.rules[focus], entry.report));
        }
      };
      const preferred = entries.find(e => e.rule === focus) || entries.find(e => e.kind !== "unchanged") || entries[0];
      output.append(more("查看全部 " + entries.length + " 条规则的变化",
        table(["规则", "变化", "分析范围"], entries.map(e => [
          choices[e.rule].name, change[e.kind], e.report ? coverage[e.report.coverage] : "缺少一版"]))),
        select("查看影响", entries, e => choices[e.rule].name + " · " + change[e.kind], preferred, selectEntry), detail);
      selectEntry(preferred);
    }
    update();
    return root;
  }

  function simulation(base, selected) {
    const rules = Object.values(base.data.rules);
    const root = box("", title("模拟改动"),
      warning("仅在内存中替换一条路径的单项输出，不修改规则、源码、历史或确认状态。"),
      note("基准 · " + base.name + " · " + rules.length + " 条规则"));
    if (!rules.length) {
      root.append(note("暂无可模拟规则。"));
      return root;
    }
    const form = box("cm-grid"), summary = box(""), output = box("");
    root.append(form, summary, output);
    function edit(rule, branch = rule.branches[0], key = Object.keys(rule.outputs)[0]) {
      const spec = rule.outputs[key];
      const old = E.resolve(rule, branch.result[key]);
      const control = field(spec, "模拟值", old);
      form.replaceChildren(
        select("模拟规则", rules, r => r.name, rule, r => edit(r)),
        select("模拟路径", branches(rule), b => b.label + (b.when ? "" : " · 默认"), branch, b => edit(rule, b, key)),
        select("调整输出", Object.keys(rule.outputs), k => rule.outputs[k].label, key, k => edit(rule, branch, k)),
        control.container);
      summary.replaceChildren(note(branch.when ? E.condition(rule, branch.when) : "其余有效输入"),
        box("cm-actions", pill("已登记值 · " + E.label(spec, old)),
          button("还原模拟", () => edit(rule, branch, key), "cm-link")));
      function update() {
        const value = control.value();
        output.replaceChildren();
        if (value === undefined) return;
        if (value === old) {
          output.append(note("调整模拟值即可查看受影响的输入和命中路径。"));
          return;
        }
        const candidate = E.simulate(rule, branch.id, key, value);
        output.append(section("模拟影响", reportView(rule, candidate, E.compare(rule, candidate), ["已登记", "模拟"])),
          section("条件试算", trial(candidate, rule)));
      }
      control.container.addEventListener("input", update);
      control.container.addEventListener("change", update);
      update();
    }
    edit(rules.find(r => r.id === selected) || rules[0]);
    return root;
  }

  function versionsFor(bundle) {
    const versions = bundle.versions.map(data => ({name: data.id, data}));
    const draft = bundle.working;
    if (draft) {
      const last = bundle.versions.at(-1);
      const same = last && Object.keys(last.rules).every(id => own(draft.rules, id) && E.sameBehavior(last.rules[id], draft.rules[id]))
        && Object.keys(draft.rules).every(id => own(last.rules, id) || draft.states[id].backfill);
      const backfill = Object.values(draft.states).some(s => s.backfill);
      const name = same ? (backfill ? "当前清单（含补录）" : "当前清单（覆盖更新）") : "当前工作版（预览）";
      versions.push({name, data: draft});
    }
    return versions;
  }

  function workspaceView(data) {
    E.validateSnapshot(data.snapshot, true);
    const {status, gaps, pending} = data.review;
    if (!["passed", "needs_review"].includes(status) || !Number.isSafeInteger(gaps) || gaps < 0 ||
        !Array.isArray(pending) || pending.some(p => typeof p.rule !== "string" || !Number.isSafeInteger(p.changes))) {
      throw new Error("工作区核对信息无效");
    }
    return {name: "工作区预览", data: data.snapshot, review: data.review};
  }

  function mount(root, data, options = {}) {
    active.get(root)?.destroy();
    root.replaceChildren();
    if (data?.protocol !== 1 || typeof data.developer !== "boolean" ||
        Object.keys(data).some(k => !["protocol", "bundle", "developer", "workspace"].includes(k)) ||
        (own(data, "workspace") && (!data.developer || !data.workspace))) {
      throw new Error("不支持的阅读协议");
    }
    const bundle = E.validateBundle(data.bundle);
    const versions = versionsFor(bundle);
    const latest = versions.at(-1);
    if (data.workspace) versions.push(workspaceView(data.workspace));
    let current = versions.at(-1);
    let page = "overview", context = {}, disposed = false, loading = false;
    const embedded = options.navigation === "top";
    const shell = box(embedded ? "cm-reader cm-embedded" : "cm-reader");
    // Observe the host, not the window. A collapsed application menu can
    // change the available area without firing a viewport resize event.
    let resize;
    const Observer = root.ownerDocument.defaultView?.ResizeObserver;
    const observer = embedded && Observer ? new Observer(() => resize?.(shell.clientWidth >= 980)) : null;
    observer?.observe(shell);
    const handle = {destroy() {
      disposed = true;
      observer?.disconnect();
      resize = undefined;
      shell.remove();
      if (active.get(root) === handle) active.delete(root);
    }};
    active.set(root, handle);
    root.append(shell);

    let restorePosition;
    function go(next, state = {}) {
      if (disposed) return;
      page = next;
      context = state;
      restorePosition = undefined;
      render();
      if (restorePosition) {
        restorePosition();
        restorePosition = undefined;
        return;
      }
      shell.querySelector(".cm-main").focus({preventScroll: true});
      if (shell.getBoundingClientRect().top < 0) shell.scrollIntoView?.({block: "start"});
    }

    async function openWorkspace(event) {
      if (loading) return;
      loading = true;
      const node = event.currentTarget;
      node.disabled = true;
      node.textContent = "正在核对…";
      try {
        const preview = workspaceView(await options.loadWorkspace());
        if (disposed || !shell.contains(node)) return;
        versions.push(preview);
        draft = undefined;
        current = preview;
        go("overview");
      } catch {
        node.disabled = false;
        node.textContent = "工作区不可用，重试";
      } finally {
        loading = false;
      }
    }

    // Retain user-entered text only for the current rule and snapshot, never
    // in host storage, and never use a display decimal as a scaled integer.
    let draft;
    function draftFor(rule) {
      if (draft?.version !== current || draft.rule !== rule) {
        draft = {version: current, rule, fields: Object.create(null)};
      }
      return draft.fields;
    }

    function content(snapshot) {
      const {rules, states} = snapshot;
      const rule = context.id && own(rules, context.id) ? rules[context.id] : null;
      if (page === "catalog") return catalog(snapshot, context.module, go, embedded);
      if (page === "simulation") return simulation(latest, context.id);
      if (page === "compare") {
        const index = context.id || current.review || bundle.versions.length < 2
          ? versions.indexOf(current) : bundle.versions.length - 1;
        const start = index > 0 ? index - 1 : 1;
        return comparison(versions, versions[start], versions[index], context.id);
      }
      if (page === "rule" && rule) {
        const view = diagram(rule, {initial: draftFor(rule)});
        return box("cm-rule",
          context.origin ? returnLink(snapshot, context.origin, go) : button("← 返回规则目录", () => go("catalog", {module: context.module}), "cm-link"),
          box("cm-rule-head", title(rule.name),
            box("cm-actions", button("条件试算", () => go("trial", {...context, id:rule.id}), "cm-primary"),
              button("两版影响", () => go("compare", {id: rule.id})))),
          stateTags(states[rule.id]), view, definition(snapshot, rule, go));
      }
      if (page === "trial") {
        const choices = Object.values(rules), selected = rule || choices[0];
        if (!selected) return box("", title("条件试算"), note("本版尚无可试算规则。"));
        return box("cm-trial", context.origin && returnLink(snapshot, context.origin, go), box("cm-rule-head",
          select("选择规则", choices, r => r.name, selected, r => go("trial", {id: r.id})),
          button("查看判断依据 →", () => go("rule", {...context, id:selected.id}), "cm-link")),
          stateTags(states[selected.id]), note("仅用示例试算，不填写个人信息。"),
          trial(selected, null, draftFor(selected)));
      }
      return overview(snapshot, go, context, restore => { restorePosition = restore; },
        embedded ? {wide:shell.clientWidth >= 980, observe:fn => { resize = fn; }} : null);
    }

    function render() {
      resize = undefined;
      const snapshot = current.data;
      const {project} = snapshot;
      const nav = el("nav", embedded ? "cm-nav cm-top-nav" : "cm-nav");
      nav.setAttribute("aria-label", "阅读内容");
      for (const [key, name] of [["overview", "项目总览"], ["catalog", "全部规则"], ["trial", "条件试算"], ["compare", "版本比较"]]) {
        nav.append(button(name, () => go(key, key === "trial" ? {id: context.id, origin:context.id && context.origin} : {}), "cm-nav-item",
          embedded
            ? page === key || (page === "rule" && key === "catalog")
            : (page === key && (page !== "catalog" || !context.module)) || (page === "rule" && key === "catalog" && !context.module)));
      }
      if (!embedded) {
        if (project.workflows?.length) {
          nav.append(el("span", "cm-group", "业务链路"));
          for (const w of project.workflows) {
            nav.append(button(w.title, () => go("overview", {workflow:w.id}), "cm-nav-item cm-workflow-nav",
              page === "overview" && (context.workflow || project.workflows[0].id) === w.id));
          }
        }
        nav.append(el("span", "cm-group", "业务模块"));
        for (const m of project.modules) {
          nav.append(button([el("span", "", m.name), el("small", "", String(m.questions.length))],
            () => go("catalog", {module: m.id}), "cm-nav-item", page !== "trial" && context.module === m.id));
        }
      }
      const devNav = embedded ? el("nav", "cm-dev-nav") : nav;
      if (data.developer) {
        if (embedded) devNav.setAttribute("aria-label", "开发预览");
        devNav.append(el("span", "cm-group", "开发预览"),
          button("模拟改动", () => go("simulation", {id: context.id}), "cm-nav-item", page === "simulation"));
        if (options.loadWorkspace && !versions.some(v => v.review)) {
          devNav.append(button("加载工作区预览", openWorkspace, "cm-nav-item"));
        }
      }
      const body = box("cm-main");
      body.tabIndex = -1;
      if (current.review && page === "overview") {
        const {pending, gaps} = current.review;
        body.append(warning("工作区预览 · 待复核 " + pending.length + " 条 · 覆盖缺口 " + gaps + " 项。基准为最新登记清单。"));
        if (pending.length) body.append(more("查看待复核规则", table(["规则", "待复核项"],
          pending.map(p => [p.rule, String(p.changes)]))));
      }
      body.append(content(snapshot));
      const header = el("header", "cm-header", box("cm-identity", box("cm-mark", el("i"), el("i"), el("i")),
        box("", embedded ? null : el("span", "cm-eyebrow", "CHARTMAKER  /  业务规则"), el("h1", "", project.name))));
      if (embedded) header.append(nav);
      if (embedded || (page !== "compare" && page !== "simulation")) {
        const version = select("阅读版本", versions, v => v.name, current, v => {
          draft = undefined;
          current = v;
          go("overview");
        });
        if (embedded) version.classList.add("cm-version");
        header.append(version);
      }
      if (embedded && data.developer) header.append(devNav);
      shell.replaceChildren(header, box("cm-layout", embedded ? null : nav, body),
        el("footer", "", "仅解释已登记规则。补录只扩展已知范围，项目版本不代表实际部署。"));
    }
    render();
    return handle;
  }

  global.Chartmaker = Object.freeze({mount, engine: E});
})(globalThis);
