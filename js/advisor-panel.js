window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const byId = id => document.getElementById(id);
  const date = month => `Year ${Math.floor(month / 12) + 1} · Month ${month % 12 + 1}`;
  const severity = report => report.resolved ? 'Condition cleared' : ['Watching', 'Needs attention', 'Urgent'][report.grade - 1];

  CB.AdvisorPanel = class {
    constructor({ getCity, dialogs, save, focusMap, openBudget }) {
      Object.assign(this, { getCity, dialogs, save, focusMap, openBudget });
      this.filter = null;
      this.currentReportId = null;
      this.briefingWasOpen = false;
      this.portraitCache = new Map();
      byId('btn-council').addEventListener('click', () => this.openCouncil());
      byId('advisor-peek').addEventListener('click', () => this.openCouncil());
      byId('btn-close-council').addEventListener('click', () => this.dialogs.close('council-modal'));
      for (const id of ['btn-close-advisor', 'btn-advisor-dismiss']) {
        byId(id).addEventListener('click', () => this.dialogs.close('advisor-modal'));
      }
      byId('council-roster').addEventListener('click', event => {
        const button = event.target.closest('button[data-advisor]');
        if (!button) return;
        this.filter = this.filter === button.dataset.advisor ? null : button.dataset.advisor;
        this.renderCouncil();
        byId('council-roster').querySelector(`button[data-advisor="${button.dataset.advisor}"]`).focus();
      });
      byId('council-all').addEventListener('click', () => { this.filter = null; this.renderCouncil(); });
      byId('council-reports').addEventListener('click', event => {
        const button = event.target.closest('[data-report]');
        if (button) this.openReport(button.dataset.report);
      });
      byId('council-auto').addEventListener('change', event => {
        this.getCity().advisors.autoBriefings = event.target.checked;
        this.save();
      });
      byId('btn-advisor-council').addEventListener('click', () => {
        this.dialogs.close('advisor-modal');
        this.openCouncil();
      });
      byId('btn-advisor-map').addEventListener('click', () => {
        const report = this.getCity().advisors.history.find(r => r.id === this.currentReportId);
        if (!report) return;
        this.dialogs.close('advisor-modal');
        if (!byId('council-modal').classList.contains('hidden')) this.dialogs.close('council-modal');
        if (report.budget) this.openBudget();
        else this.focusMap(report);
      });
    }
    reset() {
      for (const id of ['advisor-modal', 'council-modal']) {
        if (!byId(id).classList.contains('hidden')) this.dialogs.close(id);
      }
      this.filter = null;
      this.currentReportId = null;
      this.portraitCache.clear();
      this.roster = CB.createAdvisorRoster(this.getCity().seed);
      this.updateSummary();
    }
    portrait(id, mood = 'calm') {
      const city = this.getCity(), key = `${id}:${city.climateId}:${mood}`;
      if (!this.portraitCache.has(key)) this.portraitCache.set(key,
        CB.advisorPortraitSVG(this.roster.find(p => p.id === id), city.climateId, mood, true));
      return this.portraitCache.get(key);
    }
    updateSummary() {
      if (!this.roster) this.roster = CB.createAdvisorRoster(this.getCity().seed);
      const council = this.getCity().advisors;
      const count = council.unreadCount;
      byId('council-count').textContent = count;
      byId('council-count').classList.toggle('hidden', count === 0);
      byId('btn-council').setAttribute('aria-label', `City council${count ? `, ${count} unread reports` : ''}`);
      const latest = council.history.find(r => !r.resolved) || null;
      const role = latest?.advisor || 'community';
      const svg = this.portrait(role, latest ? 'concerned' : 'calm');
      const peek = byId('advisor-peek');
      if (peek.dataset.portrait !== svg) { peek.innerHTML = svg; peek.dataset.portrait = svg; }
      peek.title = `${this.roster.find(p => p.id === role).name} · ${CB.ADVISOR_BY_ID[role].title} · Open council`;
    }
    openCouncil() {
      this.renderCouncil();
      if (byId('council-modal').classList.contains('hidden')) this.dialogs.open('council-modal');
    }
    renderCouncil() {
      const city = this.getCity(), council = city.advisors;
      byId('council-auto').checked = council.autoBriefings;
      byId('council-all').setAttribute('aria-pressed', String(!this.filter));
      byId('council-all').classList.toggle('active', !this.filter);
      byId('council-roster').innerHTML = this.roster.map(person => {
        const role = CB.ADVISOR_BY_ID[person.id];
        const active = council.history.filter(r => r.advisor === person.id && !r.resolved);
        return `<button type="button" class="council-member${this.filter === person.id ? ' selected' : ''}" data-advisor="${person.id}" aria-pressed="${this.filter === person.id}" style="--advisor-ink:${role.color}">
          <span class="council-member-portrait">${this.portrait(person.id, active.length ? 'concerned' : 'calm')}</span>
          <span class="council-member-name">${escape(person.name)}</span><span class="council-member-role">${role.title}</span>
          <span class="council-member-status">${active.length ? `${active.length} report${active.length === 1 ? '' : 's'} to review` : 'Monitoring the valley'}</span>
        </button>`;
      }).join('');
      const reports = council.history.filter(r => !this.filter || r.advisor === this.filter);
      byId('council-reports').innerHTML = reports.length ? reports.map(report => {
        const role = CB.ADVISOR_BY_ID[report.advisor];
        const person = this.roster.find(p => p.id === role.id);
        return `<button type="button" class="council-report${!report.read && !report.resolved ? ' unread' : ''}${report.resolved ? ' resolved' : ''}" data-report="${report.id}">
          <span class="council-report-portrait">${this.portrait(role.id, report.resolved ? 'hopeful' : 'concerned')}</span>
          <span class="council-report-copy"><span class="council-report-meta">${date(report.month)} · ${escape(person.name)}${!report.read && !report.resolved ? ' · Unread' : ''}</span>
          <strong>${escape(report.title)}</strong><span>${escape(report.evidence[0] || role.title)}</span></span>
          <span class="advisor-severity${report.resolved ? ' cleared' : ` level-${report.grade}`}">${severity(report)}</span>
        </button>`;
      }).join('') : `<div class="council-empty"><span aria-hidden="true">✦</span><strong>${this.filter ? 'No reports from this advisor yet' : 'A new chapter for your valley'}</strong><p>As months pass, your advisors report problems and meaningful changes. Their evidence, recommendations and map links will stay here.</p></div>`;
    }
    openReport(id, automatic = false) {
      const city = this.getCity(), report = city.advisors.readReport(id, automatic);
      if (!report) return;
      this.currentReportId = id;
      const role = CB.ADVISOR_BY_ID[report.advisor], person = this.roster.find(p => p.id === role.id);
      byId('advisor-modal').style.setProperty('--advisor-ink', role.color);
      byId('advisor-dateline').textContent = `${date(report.month)} · Valley briefing`;
      byId('advisor-portrait').innerHTML = this.portrait(role.id, report.resolved ? 'hopeful' : 'concerned');
      byId('advisor-name').textContent = person.name;
      byId('advisor-role').textContent = role.title;
      byId('advisor-latitude').textContent = `${city.getClimate().name} · ${city.getClimate().lat}`;
      byId('advisor-modal-title').textContent = report.title;
      byId('advisor-voice').textContent = role.voice;
      byId('advisor-message').textContent = report.message;
      byId('advisor-recommendation').textContent = report.action;
      byId('advisor-evidence').innerHTML = report.evidence.map(e => `<li>${escape(e)}</li>`).join('');
      const badge = byId('advisor-severity');
      badge.textContent = severity(report);
      badge.className = `advisor-severity ${report.resolved ? 'cleared' : `level-${report.grade}`}`;
      byId('btn-advisor-map').textContent = report.budget ? 'Open budget' : ['flood', 'fire'].includes(report.key) && report.sites?.length ?
        `Show ${report.sites.length} ${report.key === 'fire' ? 'burned' : 'flooded'} tile${report.sites.length === 1 ? '' : 's'}` : report.target ?
        `Inspect site · ${CB.OVERLAY_BY_ID[report.overlay]?.label || 'Map'}` : `Show ${CB.OVERLAY_BY_ID[report.overlay]?.label || 'map'}`;
      byId('btn-advisor-map').classList.toggle('hidden', !report.budget && !report.overlay);
      this.updateSummary();
      this.dialogs.open('advisor-modal');
      this.save();
    }
    maybeBrief() {
      if (this.dialogs.isOpen) return;
      const report = this.getCity().advisors.nextBriefing();
      if (report) this.openReport(report.id, true);
    }
    onDialogChange() {
      const open = !byId('advisor-modal').classList.contains('hidden');
      if (this.briefingWasOpen && !open && !byId('council-modal').classList.contains('hidden')) {
        this.renderCouncil();
        byId('council-reports').querySelector(`[data-report="${this.currentReportId}"]`)?.focus();
      }
      this.briefingWasOpen = open;
    }
  };
})(window.CityBuilder);
