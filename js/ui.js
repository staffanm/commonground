window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  CB.setActiveButtons = function (container, selector, matches) {
    container.querySelectorAll(selector).forEach((button) => {
      const active = matches(button);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  };

  // Scores in the right panel. Ids match simulation.metrics, .ecology and .breakdown.
  CB.PILLARS = [
    { id: 'citizens', label: '🏡 Neighbors' },
    { id: 'companies', label: '🏪 Businesses' },
    { id: 'organic', label: '🦋 Nature' },
  ];
  CB.ECO_SCORES = [
    { id: 'pollinators', label: '🐝 Pollinators' },
    { id: 'songbirds', label: '🐦 Songbirds' },
    { id: 'aquatic', label: '🐸 Aquatic' },
    { id: 'wildlife', label: '🦊 Wildlife' },
  ];

  // A "why" list: every term that adds to, subtracts from or multiplies a number.
  // rows: [{ label, value }] or [{ label, factor }]. The largest drag is marked.
  CB.whyListHtml = function (rows, { digits = 0, total, totalLabel = 'Total' } = {}) {
    if (!rows || rows.length === 0) return '<div class="why-row"><span>Nothing nearby affects this tile.</span></div>';
    const signed = (v) => {
      const text = Math.abs(v).toFixed(digits);
      return `${v < 0 && Number(text) !== 0 ? '−' : '+'}${text}`;
    };
    const drag = (row) => (row.factor !== undefined ? (row.factor - 1) * 100 : row.value);
    const worst = rows.reduce((a, b) => (drag(b) < drag(a) ? b : a), rows[0]);
    const lines = rows.map((row) => {
      const amount = drag(row);
      const cls = (amount < 0 ? ' neg' : '') + (row === worst && amount < 0 ? ' worst' : '');
      const text = row.factor !== undefined ? `× ${row.factor.toFixed(2)}` : signed(row.value);
      return `<div class="why-row${cls}"><span>${row.label}</span><strong>${text}</strong></div>`;
    });
    if (total !== undefined) {
      lines.push(`<div class="why-row why-total"><span>${totalLabel}</span><strong>${total}</strong></div>`);
    }
    return lines.join('');
  };

  // One dialog lifecycle: backdrop, Escape, focus restoration and keyboard trapping.
  CB.Dialogs = class {
    constructor(ids, onChange = () => {}) {
      this.elements = ids.map((id) => document.getElementById(id));
      this.openers = new Map();
      this.onChange = onChange;
      this.elements.forEach((element) => {
        const box = element.querySelector('.modal-box');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.tabIndex = -1;
        const heading = box.querySelector('h2');
        heading.id = `${element.id}-title`;
        box.setAttribute('aria-labelledby', heading.id);
        element.addEventListener('click', (event) => {
          if (event.target === element) this.close(element.id);
        });
      });
      document.addEventListener('keydown', (event) => {
        const top = this.elements.filter((el) => !el.classList.contains('hidden')).at(-1);
        if (!top) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          this.close(top.id);
        }
        if (event.key !== 'Tab') return;
        const focusable = [...top.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter(
          (el) => !el.disabled && el.getClientRects().length,
        );
        const first = focusable[0],
          last = focusable.at(-1);
        if (!first) {
          event.preventDefault();
          return;
        }
        if (
          event.shiftKey &&
          (document.activeElement === first || !focusable.includes(document.activeElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || !focusable.includes(document.activeElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      });
    }
    get isOpen() {
      return this.elements.some((el) => !el.classList.contains('hidden'));
    }
    open(id) {
      const element = document.getElementById(id);
      this.openers.set(id, document.activeElement);
      element.classList.remove('hidden');
      element.querySelector('.modal-box').focus();
      this.onChange();
    }
    close(id) {
      document.getElementById(id).classList.add('hidden');
      const opener = this.openers.get(id);
      if (opener?.isConnected) opener.focus();
      this.openers.delete(id);
      this.onChange();
    }
  };
})(window.CityBuilder);
