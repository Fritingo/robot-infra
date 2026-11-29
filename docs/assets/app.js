(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("robot-infra-theme");
  if (saved === "light" || saved === "dark") {
    root.setAttribute("data-theme", saved);
  }
  const toggleBtn = document.getElementById("themeToggle");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
      root.setAttribute("data-theme", next);
      localStorage.setItem("robot-infra-theme", next);
    });
  }

  // Highlight active sidebar link
  const current = location.pathname.split("/").pop() || "index.html";
  document.querySelectorAll(".nav-list a").forEach((a) => {
    const href = a.getAttribute("href");
    if (href === current) a.classList.add("active");
  });

  // Scoped tabs
  document.querySelectorAll(".tabs").forEach((group) => {
    const btns = group.querySelectorAll(".tab-btn");
    const parent = group.parentElement;
    btns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        btns.forEach((b) => b.classList.toggle("active", b === btn));
        parent.querySelectorAll(":scope > .tab-panel").forEach((p) => {
          p.classList.toggle("active", p.getAttribute("data-panel") === target);
        });
      });
    });
  });

  // Copy buttons
  document.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pre = btn.closest(".code-block").querySelector("pre");
      const code = pre ? pre.innerText : "";
      const done = () => {
        const old = btn.textContent;
        btn.textContent = "已複製 ✓";
        setTimeout(() => (btn.textContent = old), 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(done);
      } else {
        const ta = document.createElement("textarea");
        ta.value = code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        done();
      }
    });
  });

  // Generic table filter
  const filterInput = document.getElementById("tableFilter");
  const filterCount = document.getElementById("tableFilterCount");
  if (filterInput) {
    const apply = () => {
      const q = filterInput.value.trim().toLowerCase();
      let matched = 0, total = 0;
      document.querySelectorAll(".filterable-table tbody tr").forEach((row) => {
        total++;
        const hit = !q || row.innerText.toLowerCase().includes(q);
        row.classList.toggle("hidden-row", !hit);
        if (hit) matched++;
      });
      if (filterCount) {
        filterCount.textContent = q ? `符合 ${matched} / ${total} 筆` : `共 ${total} 筆`;
      }
    };
    filterInput.addEventListener("input", apply);
    apply();
  }
})();
