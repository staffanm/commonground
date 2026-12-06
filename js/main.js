window.CityBuilder = window.CityBuilder || {};

(function (CB) {
  class GameController {
    constructor() {
      this.viewport = document.getElementById('viewport');
      this.sim = new CB.CitySimulation();
      this.renderer = new CB.Renderer3D(this.viewport);

      this.activeCategory = 'zones';
      this.activeTool = 'inspect'; // Always start safely in Inspect mode!
      this.simSpeed = 1; // 0 = paused, 1, 2, 4
      this.simAccum = 0;
      this.monthInterval = 2.8; // seconds per month at 1x

      this.isPainting = false;
      this.paintedThisStroke = new Set();
      this.roadStroke = null;
      this.levelTargetElev = null;
      this.isPanning = false;
      this.panDistance = 0; // pixels moved in this pan gesture; a click is a pan that did not move
      this.panButton = 0;
      this.pendingInspect = null;
      this.suppressMenuUntil = 0;
      this.lastMouse = { x: 0, y: 0 };
      this.openWhy = new Set(['landValue']); // inspector "why" lists the player has opened
      this.keys = new Set();
      this.inspectedTile = null;
      this.activeIncident = null;
      this.toastTimer = null;

      // The open valley's entry in browser storage. Null until the player opens or starts one.
      this.cityId = null;
      this.cityName = '';

      this.dialogs = new CB.Dialogs(['budget-modal', 'setup-modal', 'help-modal', 'council-modal', 'advisor-modal'], () => {
        this.keys.clear();
        this._endGesture();
        this.advisorPanel?.onDialogChange();
        document.getElementById('date-display').classList.toggle('paused', this.simSpeed === 0 || this.dialogs.isOpen);
      });
      this.advisorPanel = new CB.AdvisorPanel({
        getCity: () => this.sim,
        dialogs: this.dialogs,
        save: () => this._saveCity(),
        focusMap: report => this._focusAdvisorReport(report),
        openBudget: () => { this._syncBudgetModal(); this.dialogs.open('budget-modal'); },
      });
      this._initUI();
      this._initEvents();
      this._measureViewInsets();
      this._refreshCity();

      this._lastFrame = performance.now();
      requestAnimationFrame((t) => this._loop(t));
    }

    _initUI() {
      // Category tabs
      const catEl = document.getElementById('category-tabs');
      catEl.innerHTML = '';
      for (const cat of CB.CATEGORIES) {
        const btn = document.createElement('button');
        btn.className = 'cat-tab' + (cat.id === this.activeCategory ? ' active' : '');
        btn.setAttribute('aria-pressed', String(cat.id === this.activeCategory));
        btn.dataset.cat = cat.id;
        btn.textContent = `${cat.icon} ${cat.label}`;
        btn.addEventListener('click', () => {
          this.activeCategory = cat.id;
          CB.setActiveButtons(catEl, '.cat-tab', b => b.dataset.cat === cat.id);
          this._renderToolPalette();
        });
        catEl.appendChild(btn);
      }
      this._renderToolPalette();

      // Overlay buttons
      const ovEl = document.getElementById('overlay-list');
      ovEl.innerHTML = '';
      for (const ov of CB.OVERLAYS) {
        const btn = document.createElement('button');
        btn.className = 'ov-btn' + (ov.id === 'none' ? ' active' : '');
        btn.setAttribute('aria-pressed', String(ov.id === 'none'));
        btn.dataset.ov = ov.id;
        btn.textContent = `${ov.icon} ${ov.label}`;
        btn.addEventListener('click', () => this._setOverlay(ov.id));
        ovEl.appendChild(btn);
      }

      // Score rows: one line per score, and a "why" list that opens under it.
      const scoreRow = (score) => `
        <button class="score-row" data-score="${score.id}" aria-expanded="false" aria-controls="why-${score.id}">
          <span class="score-label">${score.label}</span>
          <span class="score-track"><span id="bar-${score.id}" class="score-fill fill-${score.id}"></span><span id="goal-${score.id}" class="score-goal hidden"></span></span>
          <strong id="val-${score.id}" class="score-val">0</strong>
          <span id="trend-${score.id}" class="score-trend"></span>
        </button>
        <div id="why-${score.id}" class="why-list hidden"></div>`;
      for (const [containerId, scores] of [['pillar-rows', CB.PILLARS], ['eco-rows', CB.ECO_SCORES]]) {
        const container = document.getElementById(containerId);
        container.innerHTML = scores.map(scoreRow).join('');
        container.addEventListener('click', (event) => {
          const row = event.target.closest('.score-row');
          if (!row) return;
          const open = row.getAttribute('aria-expanded') !== 'true';
          row.setAttribute('aria-expanded', String(open));
          document.getElementById(`why-${row.dataset.score}`).classList.toggle('hidden', !open);
        });
      }
      document.getElementById('inspector-body').addEventListener('click', (event) => {
        const row = event.target.closest('.insp-why');
        if (!row) return;
        const id = row.dataset.why;
        if (this.openWhy.has(id)) this.openWhy.delete(id); else this.openWhy.add(id);
        if (this.inspectedTile) this._inspectTile(this.inspectedTile);
      });

      // Help / Tutorial modal
      const closeHelp = () => this.dialogs.close('help-modal');
      document.getElementById('btn-help').addEventListener('click', () => this.dialogs.open('help-modal'));
      document.getElementById('btn-close-help').addEventListener('click', closeHelp);
      document.getElementById('btn-start-playing').addEventListener('click', closeHelp);

      // New Valley Setup modal (Map Size & Climate/Latitude Difficulty Select)
      this.setupSize = this.sim.size || 34;
      this.setupClimate = this.sim.climateId || 'temperate';
      this._initSetupModal();
      if (!window.location.search.includes('nohelp')) {
        this._openSetupModal(true);
      }

      // Speed controls
      document.querySelectorAll('.spd-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.setSpeed(Number(btn.dataset.speed));
        });
      });

      // Camera controls
      document.getElementById('btn-cam-mode').addEventListener('click', () => {
        const mode = this.renderer.toggleCameraMode();
        document.getElementById('btn-cam-mode').textContent = mode === 'iso' ? '📐 Isometric' : '🎥 Perspective';
      });
      document.getElementById('btn-rot-l').addEventListener('click', () => this.renderer.rotateBy(-Math.PI / 4));
      document.getElementById('btn-rot-r').addEventListener('click', () => this.renderer.rotateBy(Math.PI / 4));
      document.getElementById('btn-zoom-in').addEventListener('click', () => this.renderer.zoomBy(1.2));
      document.getElementById('btn-zoom-out').addEventListener('click', () => this.renderer.zoomBy(0.83));
      document.getElementById('btn-cam-reset').addEventListener('click', () => this.renderer.resetCamera());
      const fullscreenBtn = document.getElementById('btn-fullscreen');
      if (!document.documentElement.requestFullscreen) fullscreenBtn.classList.add('hidden');
      fullscreenBtn.addEventListener('click', () => {
        const change = document.fullscreenElement
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen();
        change.catch(() => this.showToast('⚠️ The browser did not allow full screen. Try F11.'));
      });
      document.addEventListener('fullscreenchange', () => {
        fullscreenBtn.textContent = document.fullscreenElement ? '🗗 Exit full screen' : '⛶ Full screen';
      });

      // Top actions
      document.getElementById('btn-save').addEventListener('click', () => {
        if (this._saveCity()) {
          this.showToast(`💾 ${this.cityName} is saved.`);
        } else {
          this.showToast('⚠️ Browser storage is unavailable or full. Your valley is still open.');
        }
      });
      document.getElementById('btn-newmap').addEventListener('click', () => {
        this._openSetupModal();
      });
      // Autosave when the player leaves or hides the page.
      window.addEventListener('pagehide', () => this._saveCity());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this._saveCity();
      });

      // Cancel active build tool button
      document.getElementById('btn-cancel-tool').addEventListener('click', () => this.setActiveTool('inspect'));

      // Inspector close
      document.getElementById('btn-close-inspector').addEventListener('click', () => {
        this._clearInspector();
      });
      document.getElementById('btn-incident-prev').addEventListener('click', () => this._showIncidentSite(-1, true));
      document.getElementById('btn-incident-next').addEventListener('click', () => this._showIncidentSite(1, true));
      document.getElementById('btn-incident-all').addEventListener('click', () => {
        if (this.activeIncident) this.renderer.focusTiles(this.activeIncident.sites);
      });
      document.getElementById('btn-incident-close').addEventListener('click', () => {
        this._clearMapIncident();
        if (this.inspectedTile && !document.getElementById('inspector-card').classList.contains('hidden'))
          this._inspectTile(this.inspectedTile);
      });
      document.getElementById('incident-actions').addEventListener('click', event => {
        const button = event.target.closest('button[data-incident-action]');
        if (!button || !this.activeIncident) return;
        if (button.dataset.incidentAction === 'cutaway') {
          this.renderer.setIncidentCutaway(!this.renderer.incidentCutaway);
          this._renderMapIncident();
        } else this._prepareIncidentPlan(Number(button.dataset.incidentAction));
      });
      document.getElementById('recent-incident-key').addEventListener('click', event => {
        const button = event.target.closest('button[data-incident-kind]');
        if (button) this._focusRecentDamage(button.dataset.incidentKind);
      });

      // Budget & Policies modal
      document.getElementById('btn-budget').addEventListener('click', () => {
        this._syncBudgetModal();
        this.dialogs.open('budget-modal');
      });
      document.getElementById('btn-close-budget').addEventListener('click', () => this.dialogs.close('budget-modal'));
      const panelsButton = document.getElementById('btn-panels');
      panelsButton.addEventListener('click', () => {
        const open = document.body.classList.toggle('panels-open');
        panelsButton.setAttribute('aria-expanded', String(open));
      });

      document.getElementById('tax-controls').innerHTML = CB.TAX_RULES.map(tax => `
        <div class="slider-row">
          <label for="tax-${tax.id}">${tax.label}<strong id="tax-${tax.id}-val"></strong></label>
          <input type="range" id="tax-${tax.id}" min="4" max="15" value="${tax.defaultRate}" />
        </div>`).join('');
      document.getElementById('policy-controls').innerHTML = CB.POLICIES.map(policy => `
        <label class="policy-toggle">
          <input type="checkbox" id="policy-${policy.id}" />
          <div><strong>${policy.name} (<span id="policy-cost-${policy.id}">$${policy.cost}/mo</span>)</strong>
            <small>${policy.desc}</small><small>${CB.policyCostDescription(policy)}</small></div>
        </label>`).join('');

      const bindTax = (id, key, labelId) => {
        const el = document.getElementById(id);
        el.addEventListener('input', () => {
          this.sim.taxes[key] = Number(el.value);
          document.getElementById(labelId).textContent = `${el.value}%`;
          this.sim.recomputeFields();
          this._updateHUD();
          this._syncBudgetModal();
        });
      };
      CB.TAX_RULES.forEach(tax => bindTax(`tax-${tax.id}`, tax.id, `tax-${tax.id}-val`));
      document.getElementById('maintenance').addEventListener('input', (event) => {
        this.sim.maintenance = Number(event.target.value);
        this.sim.recomputeFields();
        this._updateHUD();
        this._syncBudgetModal();
      });

      const bindPolicy = (id, key) => {
        const el = document.getElementById(id);
        el.addEventListener('change', () => {
          this.sim.policies[key] = el.checked;
          this.sim.recomputeFields();
          this.renderer.syncSimulation(this.sim);
          this._updateHUD();
          this._syncBudgetModal();
        });
      };
      CB.POLICIES.forEach(policy => bindPolicy(`policy-${policy.id}`, policy.id));

      const bindLoan = (id, action) => {
        document.getElementById(id).addEventListener('click', () => {
          const result = this.sim[action]();
          if (!result.ok) this.showToast(`⚠️ ${result.reason}`);
          this._updateHUD();
          this._syncBudgetModal();
        });
      };
      bindLoan('btn-loan-take', 'takeLoan');
      bindLoan('btn-loan-repay', 'repayLoan');
    }

    _endGesture() {
      const hadRoadStroke = Boolean(this.roadStroke);
      this.isPainting = false;
      this.roadStroke = null;
      this.renderer.setRoadPreview();
      this.paintedThisStroke.clear();
      this.levelTargetElev = null;
      this.isPanning = false;
      this.pendingInspect = null;
      if (hadRoadStroke) this._updateToolDesc();
      if (this.incidentPlan) {
        this.incidentPlan = null;
        if (this.activeIncident) this._renderMapIncident();
      }
    }

    // Tell the renderer how much of the screen the top bar and the build dock cover.
    _measureViewInsets() {
      let top = document.getElementById('top-bar').getBoundingClientRect().bottom;
      if (!document.getElementById('map-incident').classList.contains('hidden') || !document.getElementById('toast').classList.contains('hidden'))
        top = Math.max(top, document.getElementById('map-status').getBoundingClientRect().bottom + 10);
      const dock = document.getElementById('bottom-dock').getBoundingClientRect().top;
      this.renderer.setViewInsets(Math.max(0, top), Math.max(0, window.innerHeight - dock));
    }

    _clearInspector() {
      this.inspectedTile = null;
      this.renderer.setSelected(null);
      document.getElementById('inspector-card').classList.add('hidden');
    }

    _refreshCity() {
      this._endGesture();
      this._clearMapIncident();
      this.keys.clear();
      this.simAccum = 0;
      this._clearInspector();
      this.renderer.setHover(null, false);
      this.setActiveTool('inspect');
      this._renderToolPalette();
      this.renderer.syncSimulation(this.sim);
      this.renderer.resetCamera();
      this.advisorPanel.reset();
      this._updateHUD();
      this._syncBudgetModal();
    }

    _setOverlay(id) {
      id = CB.resolveOverlayId(id);
      this.renderer.setOverlay(id);
      this.renderer.syncSimulation(this.sim);
      CB.setActiveButtons(document.getElementById('overlay-list'), '.ov-btn', b => b.dataset.ov === id);
      this._renderOverlayLegend(id);
      this._updateOverlayReadout(this.renderer.hoverTile || this.inspectedTile);
      this._renderIncidentKey();
    }

    _focusAdvisorReport(report) {
      this.setActiveTool('inspect');
      this._clearMapIncident();
      const isIncident = ['flood', 'fire'].includes(report.key);
      if (isIncident || report.overlay) this._setOverlay(isIncident ? 'none' : report.overlay);
      if (isIncident) {
        const sites = (report.sites?.length ? report.sites : report.target ? [report.target] : [])
          .filter(site => this.sim.grid[site.x]?.[site.y]);
        if (!sites.length) {
          this.showToast(`This older ${report.key} report has no saved tile locations. New reports will mark every affected tile.`);
          return;
        }
        this.activeIncident = { kind: report.key, month: report.month, sites, index: 0, legacy: !report.sites?.length };
        this._showIncidentSite(0);
        this.renderer.setIncidentCutaway(true);
        this._renderMapIncident();
        document.body.classList.remove('panels-open');
        document.getElementById('btn-panels').setAttribute('aria-expanded', 'false');
        return;
      }
      if (report.target && this.sim.grid[report.target.x]?.[report.target.y]) {
        const { x, y } = report.target;
        this.renderer.focusTiles([{ x, y }]);
        this._inspectTile({ x, y });
      }
    }

    _clearMapIncident() {
      this.activeIncident = null;
      this.renderer.setIncidentSites([]);
      document.getElementById('map-incident').classList.add('hidden');
      document.querySelector('.incident-report-tag')?.remove();
      this._measureViewInsets();
    }

    _showIncidentSite(index, relative = false) {
      const incident = this.activeIncident;
      if (!incident) return;
      this.setActiveTool('inspect');
      incident.index = ((relative ? incident.index + index : index) + incident.sites.length) % incident.sites.length;
      const site = incident.sites[incident.index];
      this.renderer.setIncidentSites(incident.sites, incident.index, incident.kind);
      this._inspectTile({ x: site.x, y: site.y });
      this._renderMapIncident();
      this.renderer.focusTiles([site]);
    }

    _renderMapIncident() {
      const incident = this.activeIncident;
      if (!incident) return;
      const site = incident.sites[incident.index];
      document.getElementById('incident-guidance').classList.toggle('hidden', Boolean(this.incidentPlan));
      document.getElementById('map-incident').classList.remove('hidden');
      const month = site.month ?? incident.month;
      const when = `Year ${Math.floor(month / 12) + 1}, month ${month % 12 + 1}`;
      document.getElementById('incident-title').textContent = `${incident.kind === 'fire' ? 'Fire' : 'Flood'} damage · ${incident.index + 1} of ${incident.sites.length}`;
      document.getElementById('incident-detail').textContent = `${when} · Tile (${site.x}, ${site.y})` +
        (site.peakDepth !== undefined ? ` · Peak depth ${site.peakDepth.toFixed(2)}` :
          incident.legacy ? ' · Older report: only this location was saved' : ' · Burned vegetation');
      for (const id of ['btn-incident-prev', 'btn-incident-next']) document.getElementById(id).disabled = incident.sites.length < 2;
      const advice = CB.getIncidentAdvice(this.sim, incident.kind, site, { affectedCount: incident.sites.length });
      document.getElementById('incident-site-name').textContent = advice?.title || '';
      const cell = this.sim.grid[site.x][site.y];
      document.getElementById('incident-overview').textContent = incident.kind === 'fire' ?
        `Soil water ${cell.ground.toFixed(2)} · Fire risk ${Math.round(cell.fireRisk * 100)}%. ${cell.building === 'avenue' ? 'Street trees can burn even on a Green Avenue.' : 'Open the readings for local prevention options.'}` :
        `${cell.surface < this.sim.getFloodTolerance(cell) ? 'Flood has receded' : 'Still flooded'} · Damage ${Math.round(cell.damage * 100)}%. ${cell.surface < this.sim.getFloodTolerance(cell) ? 'Let the tile recover; plan prevention if this keeps happening.' : 'Avoid further development here while the water drains.'}`;
      const detailsKey = `${incident.kind}:${site.x},${site.y}`;
      if (this.incidentDetailsKey !== detailsKey) {
        document.getElementById('incident-explanation').open = !window.matchMedia('(max-width: 760px)').matches;
        this.incidentDetailsKey = detailsKey;
      }
      document.getElementById('incident-diagnosis').textContent = advice?.diagnosis || '';
      document.getElementById('incident-recommendation').textContent = advice?.recommendation || '';
      this.incidentChoices = advice?.choices || [];
      const actions = document.getElementById('incident-actions');
      actions.innerHTML = '';
      for (const [index, choice] of this.incidentChoices.entries()) {
        const button = document.createElement('button');
        button.className = 'action-btn'; button.dataset.incidentAction = String(index);
        button.textContent = choice.label; button.title = choice.why; actions.appendChild(button);
      }
      const cutaway = document.createElement('button');
      cutaway.className = 'action-btn'; cutaway.dataset.incidentAction = 'cutaway';
      cutaway.textContent = this.renderer.incidentCutaway ? 'Show surroundings' : 'Clear view';
      cutaway.setAttribute('aria-pressed', String(Boolean(this.renderer.incidentCutaway)));
      cutaway.title = 'Temporarily hide nearby buildings around the selected site; close this report to restore them.';
      actions.appendChild(cutaway);
      this._measureViewInsets();
    }

    _prepareIncidentPlan(index) {
      const choice = this.incidentChoices?.[index];
      if (!choice) return;
      const check = this.sim.canPlace(choice.tool, choice.x, choice.y);
      if (!check.ok) { this.showToast(check.reason); this._renderMapIncident(); return; }
      this.setSpeed(0);
      this.activeCategory = CB.BUILDINGS[choice.tool].category;
      CB.setActiveButtons(document.getElementById('category-tabs'), '.cat-tab', button => button.dataset.cat === this.activeCategory);
      this.setActiveTool(choice.tool); this._renderToolPalette();
      this.incidentPlan = choice;
      this._renderMapIncident();
      this.renderer.setRoadPreview([{ x: choice.x, y: choice.y, valid: true }]);
      this.showToast(`${CB.BUILDINGS[choice.tool].name} at (${choice.x}, ${choice.y}) · $${check.cost}. Click the green plot to build. Esc cancels.`);
      this.renderer.focusTiles([choice]);
    }

    _renderIncidentKey() {
      const key = document.getElementById('recent-incident-key');
      if (!key) return;
      const sites = this.sim.getRecentIncidentSites();
      const floods = sites.filter(site => site.kind === 'flood').length;
      const fires = sites.filter(site => site.kind === 'fire').length;
      key.classList.toggle('hidden', this.renderer.overlayMode !== 'none' || sites.length === 0);
      key.innerHTML = `<button type="button" class="incident-jump incident-all" data-incident-kind="all" title="Center the map on all recent damage">Recent damage · past ${CB.INCIDENT_MONTHS} months</button>` +
        (floods ? `<button type="button" class="incident-jump incident-water" data-incident-kind="flood" title="Center the map on recently flooded tiles">💧 Flooded · ${floods} tile${floods === 1 ? '' : 's'}</button>` : '') +
        (fires ? `<button type="button" class="incident-jump incident-fire" data-incident-kind="fire" title="Center the map on recently burned tiles">🔥 Burned · ${fires} tile${fires === 1 ? '' : 's'}</button>` : '');
    }

    _focusRecentDamage(kind) {
      const sites = this.sim.getRecentIncidentSites().filter(site => kind === 'all' || site.kind === kind);
      if (!sites.length) return;
      if (kind !== 'all') {
        sites.sort((a, b) => (this.sim.grid[b.x][b.y].damage + (b.peakDepth || 0)) -
          (this.sim.grid[a.x][a.y].damage + (a.peakDepth || 0)));
        this._focusAdvisorReport({ key: kind, sites, month: sites[0].month });
        return;
      }
      this.setActiveTool('inspect');
      this._clearMapIncident();
      this._clearInspector();
      this.renderer.focusTiles(sites);
      document.body.classList.remove('panels-open');
      document.getElementById('btn-panels').setAttribute('aria-expanded', 'false');
    }

    setActiveTool(toolId) {
      this._endGesture();
      this.activeTool = toolId;
      CB.setActiveButtons(document, '.tool-card', b => b.dataset.tool === toolId);
      this._updateToolDesc();
    }

    _renderToolPalette() {
      const pal = document.getElementById('tool-palette');
      pal.innerHTML = '';
      const tools = Object.values(CB.BUILDINGS).filter((b) => b.category === this.activeCategory);

      // Browsing tabs does NOT silently arm a build tool!
      for (const tool of tools) {
        const btn = document.createElement('button');
        btn.className = 'tool-card' + (tool.id === this.activeTool ? ' active' : '');
        btn.setAttribute('aria-pressed', String(tool.id === this.activeTool));
        const preview = () => { document.getElementById('tool-desc').textContent = CB.describeBuilding(tool.id); };
        btn.addEventListener('mouseenter', preview);
        btn.addEventListener('focus', preview);
        btn.addEventListener('mouseleave', () => this._updateToolDesc());
        btn.addEventListener('blur', () => this._updateToolDesc());
        btn.dataset.tool = tool.id;
        const locked = !this.sim.isUnlocked(tool);
        btn.classList.toggle('locked', locked);
        const price = tool.cost > 0 ? '$' + tool.cost.toLocaleString() : 'Free';
        btn.innerHTML = `
          <span class="tool-icon">${tool.icon}</span>
          <span class="tool-name">${tool.name}</span>
          <span class="tool-cost">${locked ? `🔒 ${CB.MILESTONES.find((m) => m.id === tool.unlock).name}` : price}</span>
        `;
        btn.addEventListener('click', () => {
          if (!this.sim.isUnlocked(tool)) {
            this.showToast(`🔒 ${tool.name} unlocks at the ${CB.MILESTONES.find((m) => m.id === tool.unlock).name} milestone.`);
            return;
          }
          // Clicking an already-active build tool toggles safely back to Inspect!
          this.setActiveTool(this.activeTool === tool.id ? 'inspect' : tool.id);
        });
        pal.appendChild(btn);
      }
      this._updateToolDesc();
    }

    // While a build tool hovers a tile, the banner shows that tile's real price or why it is refused.
    _showTilePrice(check) {
      const def = CB.BUILDINGS[this.activeTool];
      const label = document.getElementById('active-tool-label');
      if (!check.ok) {
        label.textContent = `${def.icon} ${def.name} · ✕ ${check.reason}`;
      } else {
        const notes = check.notes?.length ? ` (${check.notes.join(', ')})` : '';
        const cost = check.cost ?? def.cost;
        const price = check.isUndo ? 'free undo'
          : cost < 0 ? `+$${-cost} back (refund $${check.refund}, clearing $${CB.BUILDINGS.bulldoze.cost})`
          : check.disposal > 0 ? `$${cost} (disposal of a worn building $${check.disposal}, refund $${check.refund})`
          : `$${cost}${notes}`;
        label.textContent = `${def.icon} ${def.name} · ${price}${check.warning ? ` · ⚠ ${check.warning}` : ''}`;
      }
    }

    _updateToolDesc() {
      const def = CB.BUILDINGS[this.activeTool];
      const el = document.getElementById('tool-desc');
      const banner = document.getElementById('active-tool-banner');
      const label = document.getElementById('active-tool-label');
      const canvas = this.renderer.renderer.domElement;
      if (!def) return;

      if (this.activeTool === 'inspect') {
        banner.classList.add('hidden');
        canvas.style.cursor = 'grab';
        el.textContent = 'Pick a building, click a tile to meet your valley, or drag to look around.';
      } else {
        banner.classList.remove('hidden');
        canvas.style.cursor = 'crosshair';
        const costText = def.cost > 0 ? ` $${def.cost}` : '';
        label.textContent = `${def.icon} ${def.name}${costText} · click${def.drag ? ' & drag' : ''}`;
        el.textContent = (def.upkeep ? `Upkeep $${def.upkeep}/mo · ` : '') + CB.describeBuilding(def.id);
      }
    }

    _initEvents() {
      const canvas = this.renderer.renderer.domElement;

      window.addEventListener('resize', () => {
        this._measureViewInsets();
        this.renderer.resize();
      });
      window.addEventListener('blur', () => { this.keys.clear(); this._endGesture(); });
      window.addEventListener('pointercancel', () => this._endGesture());

      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      // A right-drag that ends over a panel must not open the browser menu there.
      window.addEventListener('contextmenu', (e) => {
        if (performance.now() < this.suppressMenuUntil) e.preventDefault();
      });

      // A pan gesture: right or middle button, Shift + left, or left with the Inspect tool.
      // The canvas captures the pointer, so the gesture ends cleanly even over a panel.
      const startPan = (e, pendingInspect = null) => {
        this.isPanning = true;
        this.panDistance = 0;
        this.panButton = e.button;
        this.pendingInspect = pendingInspect;
        canvas.setPointerCapture(e.pointerId);
      };

      canvas.addEventListener('pointerdown', (e) => {
        this.lastMouse = { x: e.clientX, y: e.clientY };
        if (this.isPanning || this.isPainting) return;
        if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
          e.preventDefault();
          startPan(e);
          return;
        }
        if (e.button === 0) {
          const tile = this.renderer.pickTile(e.clientX, e.clientY);
          if (this.activeTool === 'inspect') {
            startPan(e, tile);
            return;
          }
          if (tile) {
            this.paintedThisStroke.clear();
            if (CB.BUILDINGS[this.activeTool]?.isRoad) {
              this.roadStroke = { start: tile, end: tile };
              this._previewRoadStroke(tile);
            } else if (this.activeTool === 'level') {
              this.levelTargetElev = this.sim.grid[tile.x][tile.y].elevation;
              this.paintedThisStroke.add(`${tile.x},${tile.y}`);
              this.showToast(`📏 Leveling to Elevation ${this.levelTargetElev} — drag across tiles to flatten!`);
            } else {
              this._handleTileAction(tile, false);
            }
            const def = CB.BUILDINGS[this.activeTool];
            if (def && def.drag) {
              this.isPainting = true;
            }
          }
        }
      });

      window.addEventListener('pointermove', (e) => {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };

        // A button released outside the window sends no pointerup; end the gesture here instead.
        if ((this.isPanning || this.isPainting) && e.buttons === 0) this._endGesture();

        if (this.isPanning) {
          this.panDistance += Math.abs(dx) + Math.abs(dy);
          // Small jitter during a click is not a drag.
          if (this.panDistance > 4) {
            canvas.style.cursor = 'grabbing';
            this.renderer.panByPixels(dx, dy);
          }
          return;
        }

        // Only raycast when hovering canvas directly
        if (e.target === canvas) {
          const tile = this.renderer.pickTile(e.clientX, e.clientY);
          this._updateOverlayReadout(tile);
          if (this.roadStroke) {
            this._previewRoadStroke(tile);
            return;
          }
          if (tile) {
            const opts = {
              isPaused: this.simSpeed === 0,
              ...(this.activeTool === 'level' && this.levelTargetElev !== null
                ? { targetElevation: this.levelTargetElev }
                : {}),
            };
            const check = this.sim.canPlace(this.activeTool, tile.x, tile.y, opts);
            const isInspect = this.activeTool === 'inspect';
            this.renderer.setHover(tile, check.ok || (this.activeTool === 'level' && !this.isPainting), isInspect);
            if (!isInspect) this._showTilePrice(check);
            if (this.isPainting) {
              this._handleTileAction(tile, true);
            }
          } else {
            this.renderer.setHover(null, false);
          }
        } else {
          this.renderer.setHover(null, false);
          this._updateOverlayReadout(null);
          if (this.roadStroke) this._previewRoadStroke(null);
        }
      });

      window.addEventListener('pointerup', (e) => {
        if (this.isPanning && e.button === this.panButton) {
          const clicked = this.panDistance <= 4;
          // A click with Inspect opens the tile; a quick right-click leaves build mode.
          if (clicked && e.button === 0 && this.pendingInspect) this._inspectTile(this.pendingInspect);
          if (clicked && e.button === 2 && this.activeTool !== 'inspect') this.setActiveTool('inspect');
          if (e.button === 2) this.suppressMenuUntil = performance.now() + 400;
          canvas.style.cursor = this.activeTool === 'inspect' ? 'grab' : 'crosshair';
          this._endGesture();
        } else if (!this.isPanning) {
          if (this.roadStroke && e.button === 0 && e.target === canvas) {
            this.roadStroke.end = this.renderer.pickTile(e.clientX, e.clientY);
            this._commitRoadStroke();
          }
          this._endGesture();
        }
      });

      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          this.renderer.zoomBy(factor);
        },
        { passive: false }
      );

      // Keyboard controls
      window.addEventListener('keydown', (e) => {
        if (this.dialogs.isOpen || e.defaultPrevented || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        const k = e.key.toLowerCase();
        this.keys.add(k);
        // In Isometric mode, Q/E snap cleanly by 45 deg; in Perspective mode, Q/E rotate smoothly while held!
        if (this.renderer.cameraMode === 'iso') {
          if (k === 'q' && !e.repeat) this.renderer.rotateBy(-Math.PI / 4);
          if (k === 'e' && !e.repeat) this.renderer.rotateBy(Math.PI / 4);
        }
        if (k === 'r') this.renderer.resetCamera();
        if (k === ' ' && e.target.tagName !== 'BUTTON') {
          e.preventDefault();
          this.setSpeed(this.simSpeed === 0 ? 1 : 0);
        }
        if (k === 'escape') {
          if (this.activeTool !== 'inspect') {
            this.setActiveTool('inspect');
          }
        }
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.key.toLowerCase());
      });
    }

    _checkRoadStroke() {
      const { start, end } = this.roadStroke;
      if (!end) return { tiles: [], cost: 0 };
      let cost = 0, reason = '';
      const tiles = CB.roadLine(start, end).map(tile => {
        const cell = this.sim.grid[tile.x][tile.y];
        const existing = CB.BUILDINGS[cell.building];
        const skip = existing?.isRoad && (this.activeTool === 'road' || cell.building === this.activeTool);
        const check = skip ? { ok: true, cost: 0 } : this.sim.canPlace(this.activeTool, tile.x, tile.y);
        cost += check.cost || 0;
        if (!check.ok && !reason) reason = check.reason;
        return { ...tile, skip, valid: check.ok };
      });
      if (cost > this.sim.money) reason = `Need $${cost} for this road`;
      return { tiles, cost, reason };
    }

    _previewRoadStroke(tile) {
      this.roadStroke.end = tile;
      const { tiles, cost, reason } = this._checkRoadStroke();
      this.renderer.setHover(null, false);
      this.renderer.setRoadPreview(tiles.map(t => ({ ...t, valid: t.valid && cost <= this.sim.money })));
      const def = CB.BUILDINGS[this.activeTool];
      document.getElementById('active-tool-label').textContent =
        `${def.icon} ${def.name} · ${tiles.length} tiles · $${cost} · ${reason ? `✕ ${reason}` : 'release to build'}`;
    }

    _commitRoadStroke() {
      const { tiles, reason } = this._checkRoadStroke();
      if (!tiles.length) return;
      if (tiles.length === 1) {
        this._handleTileAction(tiles[0], false);
        return;
      }
      if (reason) {
        this.showToast(`⚠️ ${reason}`);
        return;
      }
      for (const tile of tiles) {
        if (!tile.skip) this.sim.applyTool(this.activeTool, tile.x, tile.y, { isPaused: this.simSpeed === 0 });
      }
      this.renderer.syncSimulation(this.sim);
      this._updateHUD();
      if (this.inspectedTile) this._inspectTile(this.inspectedTile);
    }

    _handleTileAction(tile, isDrag) {
      if (this.activeTool === 'inspect') {
        this._inspectTile(tile);
        return;
      }
      const key = `${tile.x},${tile.y}`;
      if (isDrag && this.paintedThisStroke.has(key)) return;

      const opts = {
        isPaused: this.simSpeed === 0,
        ...(this.activeTool === 'level' && this.levelTargetElev !== null
          ? { targetElevation: this.levelTargetElev }
          : {}),
      };
      const res = this.sim.applyTool(this.activeTool, tile.x, tile.y, opts);
      if (res.ok) {
        this.paintedThisStroke.add(key);
        this.renderer.syncSimulation(this.sim);
        this._updateHUD();
        if (res.undone && !isDrag) {
          this.showToast(`↩️ Undid paused placement (+$${res.refunded} refunded, no disruption)`);
        } else if (res.compensation > 0 && !isDrag) {
          const bName = CB.BUILDINGS[res.demolishedBuilding]?.name || 'building';
          this.showToast(`⚖️ Paid $${res.cost} (incl. $${res.compensation} eminent domain compensation for Lv ${res.demolishedLevel} ${bName})`);
        } else if (res.disposal > 0 && !isDrag) {
          this.showToast(`🚜 Removed ${CB.BUILDINGS[res.demolishedBuilding].name}: $${res.disposal} disposal, $${res.refund} refunded, $${CB.BUILDINGS.bulldoze.cost} clearing`);
        } else if (res.refund > 0 && !isDrag) {
          this.showToast(`🚜 Removed ${CB.BUILDINGS[res.demolishedBuilding].name}: $${res.refund} refunded, $${CB.BUILDINGS.bulldoze.cost} clearing`);
        }
        if (this.inspectedTile && this.inspectedTile.x === tile.x && this.inspectedTile.y === tile.y) {
          this._inspectTile(tile);
        }
      } else if (!isDrag && res.reason && res.reason !== 'Tile occupied') {
        this.showToast(`⚠️ ${res.reason}`);
      } else if (!isDrag && res.reason === 'Tile occupied') {
        // Clicking an occupied tile with a build tool inspects it instead of failing silently
        this._inspectTile(tile);
      }
    }

    _renderOverlayLegend(ovId) {
      const el = document.getElementById('overlay-legend');
      const cfg = CB.OVERLAY_BY_ID[ovId];
      if (!cfg?.type) {
        el.classList.add('hidden');
        el.innerHTML = '';
        return;
      }
      el.classList.remove('hidden');
      this._measureViewInsets();
      const gradient = (channel, heading) => {
        const zero = channel.middle === undefined ? '' : `, ${CB.cssHex(channel.middle)} ${-channel.min / (channel.max - channel.min) * 100}%`;
        return `<div class="legend-channel"><strong>${heading}</strong>
          <div class="legend-bar" style="background:linear-gradient(90deg, ${CB.cssHex(channel.from)}${zero}, ${CB.cssHex(channel.to)});"></div>
          <div class="legend-labels"><span>${channel.low}</span><span>${channel.high}</span></div></div>`;
      };
      if (cfg.type === 'combined') {
        const paper = cfg.primary.middle ?? CB.lerpHex(cfg.primary.from, cfg.primary.to, 0.5);
        el.innerHTML = gradient(cfg.primary, cfg.primary.label) + cfg.secondary.map(channel => channel.kind === 'quality'
          ? gradient(channel, channel.label)
          : `<div class="legend-channel"><strong>${channel.label}</strong>
              <div class="legend-pattern-scale" aria-hidden="true">${[0, 0.4, 1].map(amount => CB.overlayPatternSVG(channel, amount, paper)).join('')}</div>
              <div class="legend-labels"><span>${channel.low}</span><span>${channel.high}</span></div></div>`).join('') +
          `<p>${cfg.note}</p><div id="overlay-readout" class="overlay-readout"></div>`;
      } else if (cfg.type === 'gradient') {
        el.innerHTML = gradient(cfg, cfg.label) + `<p>${cfg.note}</p><div id="overlay-readout" class="overlay-readout"></div>`;
      } else {
        el.innerHTML = cfg.items
          .map((it) => `<div class="legend-swatch-row"><span class="legend-swatch" style="background:${CB.cssHex(it.color)}"></span><span>${it.label}</span></div>`)
          .join('');
      }
    }

    _updateOverlayReadout(tile) {
      const el = document.getElementById('overlay-readout');
      if (!el) return;
      tile = tile || this.inspectedTile;
      const cell = tile && this.sim.grid[tile.x]?.[tile.y];
      if (!cell) { el.textContent = 'Hover or select a tile for exact readings.'; return; }
      const readings = CB.getOverlayReadings(this.renderer.overlayMode, cell);
      el.innerHTML = readings.length ? `<strong>Tile (${tile.x}, ${tile.y})</strong>` + readings
        .map(row => `<div><span>${row.label}</span><b>${row.value}</b></div>`).join('') : '';
    }

    _inspectTile(tile) {
      this.inspectedTile = tile;
      if (this.activeIncident) {
        const index = this.activeIncident.sites.findIndex(site => site.x === tile.x && site.y === tile.y);
        if (index >= 0 && index !== this.activeIncident.index) {
          this.activeIncident.index = index;
          this.renderer.setIncidentSites(this.activeIncident.sites, index, this.activeIncident.kind);
          this._renderMapIncident();
        }
      }
      this.renderer.setSelected(tile);
      const cell = this.sim.grid[tile.x][tile.y];
      const card = document.getElementById('inspector-card');
      const body = document.getElementById('inspector-body');
      if (card.classList.contains('hidden') && window.matchMedia('(max-width: 760px)').matches) {
        document.body.classList.add('panels-open');
        document.getElementById('btn-panels').setAttribute('aria-expanded', 'true');
      }
      card.classList.remove('hidden');

      const terrainNames = {
        grass: 'Grassland',
        fertile: 'Fertile Meadow',
        water: 'River / Freshwater',
        old_forest: 'Old-Growth Forest',
        rock: `Rocky Ground (Bulldoze $${CB.SITE_COSTS.rockClearing} to clear)`,
      };

      const bDef = cell.building ? CB.BUILDINGS[cell.building] : null;
      let title = `🌱 ${terrainNames[cell.terrain]}`;
      if (bDef) {
        if (bDef.isZone) {
          if (cell.abandoned) title = `🏚️ Abandoned ${bDef.name} (Lv ${cell.level})`;
          else if (cell.level === 0) title = `${bDef.icon} ${bDef.name} Zone (Vacant)`;
          else title = `${bDef.icon} ${bDef.name} (Lv ${cell.level})`;
        } else if (bDef.isRoad && cell.terrain === CB.TERRAIN.WATER) {
          title = cell.building === 'avenue' ? '🌿 Green Eco-Bridge' : '🌉 River Bridge';
        } else if (cell.building === 'forest') {
          title = `${bDef.icon} ${bDef.name} (Stage ${cell.maturity}/3)`;
        } else {
          title = `${bDef.icon} ${bDef.name}`;
        }
      }

      let tags = '';
      const incidentSite = this.activeIncident?.sites.find(site => site.x === tile.x && site.y === tile.y);
      if (incidentSite) {
        const name = this.activeIncident.kind === 'fire' ? '🔥 Reported fire damage' : '🌧️ Reported flood damage';
        tags += `<span class="tag bad incident-report-tag">${name}${incidentSite.peakDepth !== undefined ? ` · peak depth ${incidentSite.peakDepth.toFixed(2)}` : ''}</span>`;
      }
      for (const site of this.sim.getRecentIncidentSites().filter(site => site.x === tile.x && site.y === tile.y)) {
        if (incidentSite && site.kind === this.activeIncident.kind && site.month === this.activeIncident.month) continue;
        tags += `<span class="tag bad">${site.kind === 'fire' ? '🔥 Burned' : '🌧️ Flood damage'} · Y${Math.floor(site.month / 12) + 1} M${site.month % 12 + 1}${
          site.peakDepth !== undefined ? ` · peak depth ${site.peakDepth.toFixed(2)}` : ''}</span>`;
      }
      if (bDef && bDef.isZone) {
        tags += `<span class="tag ${cell.powered ? 'ok' : 'bad'}">⚡ ${cell.powered ? 'Powered' : 'No Power'}</span>`;
        tags += `<span class="tag ${cell.watered ? 'ok' : 'bad'}">💧 ${cell.watered ? 'Watered' : 'No Water'}</span>`;
        tags += `<span class="tag ${cell.roadAccess ? 'ok' : 'bad'}">🛣️ ${cell.roadAccess ? 'Road' : 'No Road'}</span>`;
      }
      if (cell.corridorId >= 0) {
        const cm = this.sim.corridorMeta && this.sim.corridorMeta[cell.corridorId];
        if (cm) {
          tags += `<span class="tag ok">🦋 Corridor #${cell.corridorId + 1}: ${cm.size} tiles · ${cm.diversity} biome${cm.diversity > 1 ? 's' : ''} (+${cm.bonusPct}% bio)</span>`;
        } else {
          tags += `<span class="tag ok">🦋 Wildlife Corridor #${cell.corridorId + 1}</span>`;
        }
      } else if (cell.building === 'road') {
        tags += `<span class="tag bad">⚠️ Splits Wildlife Corridors (upgrade to Green Avenue to bridge)</span>`;
      }
      if (CB.buildingAges(CB.BUILDINGS[cell.building])) {
        const years = Math.floor(cell.age / 12), base = CB.BUILDINGS[cell.building].upkeep, now = this.sim.getUpkeep(cell);
        const removal = this.sim.getBulldozeCost(cell).total;
        tags += `<span class="tag ${now >= base * 2 ? 'bad' : 'ok'}">🔧 ${years} year${years === 1 ? '' : 's'} of wear: upkeep $${now}/mo (new $${base}). Rebuild to start again; removal ${removal < 0 ? `returns $${-removal}` : `costs $${removal}`}.</span>`;
      }
      if (cell.landmark) {
        tags += `<span class="tag ok">🌳 Landmark: ${cell.landmark} (+${Math.round(CB.LANDMARK.lodgeBonus * 100)}% lodge income, +land value nearby)</span>`;
      }
      if (bDef && bDef.isZone && !bDef.isFarm && cell.level >= 2 && !cell.abandoned && cell.transitAccess < CB.ECONOMY.denseTransitNeed) {
        tags += `<span class="tag bad">🚌 Dense block without transit: services cost ×${CB.ECONOMY.denseNoTransitServiceMult}</span>`;
      }
      if (cell.parkingShort > 0) {
        tags += `<span class="tag bad">🅿️ ${cell.parkingShort} drivers find no parking in reach</span>`;
      }
      if (bDef && bDef.parkingCap && !cell.roadAccess) {
        tags += `<span class="tag bad">🅿️ No road: this parking is not in use</span>`;
      }
      if (cell.disruption >= 1.5 || cell.constructionTimer > 0) {
        tags += `<span class="tag bad">🚧 Disruption (${cell.disruption.toFixed(1)})</span>`;
      }

      let statusRow = bDef && bDef.isZone && cell.statusNote
        ? `<div class="insp-row"><span>Status</span><strong>${cell.statusNote}</strong></div>`
        : '';
      if (bDef && bDef.isFarm) {
        const st = this.sim.stats;
        statusRow = `<div class="insp-row"><span>Pollination / pest protection</span><strong>${Math.round(cell.pollination * 100)}% / ${Math.round(cell.pestControl * 100)}%</strong></div>
          <div class="insp-row"><span>This field grows</span><strong>$${this.sim.getFarmYield(cell).toFixed(1)}/mo</strong></div>
          <div class="insp-row"><span>All farms</span><strong>sell $${st.farmIncome} of $${st.farmCapacity} grown</strong></div>`;
      }
      if (bDef && bDef.isLodge) {
        const st = this.sim.stats;
        statusRow = `<div class="insp-row"><span>All lodges earn</span><strong>$${st.lodgeIncome}/mo (${st.lodgesFilled.toFixed(1)} of ${st.lodgeCount} full)</strong></div>
          <div class="insp-row"><span>This lodge / local appeal</span><strong>${cell.visitors.toFixed(1)} guests / ${Math.round(cell.lodgeAppeal * 100)}%</strong></div>
          <div class="insp-row"><span>Reserve visitor pressure</span><strong>${cell.visitorPressure.toFixed(2)} (degrades above 1)</strong></div>
          <div class="insp-row"><span>Guests in town</span><strong>${st.lodgeGuests} guests, ${st.population.toLocaleString()} residents</strong></div>`;
      }

      const story = CB.getTileStory(this.sim, cell);
      let storyHtml = '';
      if (story) {
        let upgradeHtml = '';
        if (story.upgradeInfo) {
          const items = story.upgradeInfo.checks
            .map((ch) => `<div class="upg-item ${ch.ok ? 'ok' : ''}">${ch.ok ? '✅' : '⬜'} ${ch.text}</div>`)
            .join('');
          upgradeHtml = `
            <div class="insp-upgrade">
              <div class="upg-head">${story.upgradeInfo.header}</div>
              ${items}
            </div>
          `;
        }
        const quirkHtml = story.quirk ? `<div class="story-quirk">${story.quirk}</div>` : '';
        storyHtml = `
          <div class="insp-story">
            <div class="story-place">${story.placeName}</div>
            <div class="story-people">${story.inhabitants}</div>
            ${quirkHtml}
            <div class="story-quote">${story.quote}</div>
            ${upgradeHtml}
          </div>
        `;
      }

      // Each value opens a list of the terms it is made of (same numbers the simulation uses).
      const why = this.sim.explainTile(cell);
      const whyRow = (id, label, shown, digits, total) => {
        const open = this.openWhy.has(id);
        return `
          <button class="insp-row insp-why" data-why="${id}" aria-expanded="${open}">
            <span><span class="why-caret">${open ? '▾' : '▸'}</span> ${label}</span><strong>${shown}</strong>
          </button>
          ${open ? `<div class="why-list">${CB.whyListHtml(why[id], { digits, total })}</div>` : ''}`;
      };

      body.innerHTML = `
        <div class="insp-head">${title}</div>
        ${whyRow('landValue', 'Land Value', `${Math.round(cell.landValue)} / 100`, 0, Math.round(cell.landValue))}
        ${whyRow('greenery', 'Greenery', cell.greenery.toFixed(1), 1, cell.greenery.toFixed(1))}
        ${whyRow('pollution', 'Pollution', cell.pollution.toFixed(1), 1, cell.pollution.toFixed(1))}
        ${whyRow('biodiversity', 'Biodiversity', cell.biodiversity.toFixed(1), 1, cell.biodiversity.toFixed(1))}
        <div class="insp-row"><span>Surface / groundwater</span><strong>${cell.surface.toFixed(2)} / ${cell.ground.toFixed(2)}</strong></div>
        <div class="insp-row"><span>Water quality / absorption</span><strong>${Math.round(cell.waterQuality)}% / ${cell.absorb.toFixed(3)}</strong></div>
        <div class="insp-row"><span>Local heat / fire risk</span><strong>${cell.heat >= 0 ? '+' : ''}${cell.heat.toFixed(1)}° / ${Math.round(cell.fireRisk * 100)}%</strong></div>
        <div class="insp-row"><span>Transit / drivers without parking</span><strong>${(cell.transitAccess || 0).toFixed(1)} / ${cell.parkingShort || 0}</strong></div>
        <div class="insp-row"><span>Soil / vegetation recovery</span><strong>${Math.round(cell.soilMaturity * 100)}% / ${Math.round(cell.vegetation * 100)}%</strong></div>
        <div class="insp-row"><span>Damage / reserve wear</span><strong>${Math.round(cell.damage * 100)}% / ${Math.round(cell.reserveWear * 100)}%</strong></div>
        ${cell.stream ? '<div class="insp-row"><span>Stream</span><strong>Persistent flow · habitat and cooling</strong></div>' : ''}
        ${cell.snow > 0 ? `<div class="insp-row"><span>Snow awaiting thaw</span><strong>${cell.snow.toFixed(2)}</strong></div>` : ''}
        ${statusRow}
        ${tags ? `<div class="insp-tags">${tags}</div>` : ''}
        ${storyHtml}
        <div class="insp-row"><span>Terrain</span><strong>${terrainNames[cell.terrain]} · Elev ${cell.elevation} · (${cell.x}, ${cell.y})</strong></div>
      `;
      this._updateOverlayReadout(tile);
    }

    _initSetupModal() {
      const sizeEl = document.getElementById('size-picker');
      const climEl = document.getElementById('climate-picker');
      const sizeSelect = document.getElementById('size-select');
      const climateSelect = document.getElementById('climate-select');
      const chooseSize = size => {
        this.setupSize = Number(size);
        sizeSelect.value = String(this.setupSize);
        CB.setActiveButtons(sizeEl, '.choice-card', b => Number(b.dataset.size) === this.setupSize);
      };
      const chooseClimate = climate => {
        this.setupClimate = climate;
        climateSelect.value = climate;
        this._suggestCityName(false);
        CB.setActiveButtons(climEl, '.choice-card', b => b.dataset.climate === climate);
        this._updateSetupClimate();
      };

      sizeEl.innerHTML = '';
      sizeSelect.innerHTML = '';
      for (const s of CB.MAP_SIZES) {
        const option = document.createElement('option');
        option.value = String(s.size);
        option.textContent = `${s.label} · ${s.size}×${s.size}`;
        sizeSelect.appendChild(option);
        const btn = document.createElement('button');
        btn.className = 'choice-card' + (s.size === this.setupSize ? ' active' : '');
        btn.setAttribute('aria-pressed', String(s.size === this.setupSize));
        btn.dataset.size = s.size;
        btn.innerHTML = `
          <div class="choice-head"><span>${s.label}</span></div>
          <div class="choice-sub">${s.desc}</div>
        `;
        btn.addEventListener('click', () => chooseSize(s.size));
        sizeEl.appendChild(btn);
      }

      climEl.innerHTML = '';
      climateSelect.innerHTML = '';
      for (const c of Object.values(CB.CLIMATES)) {
        const option = document.createElement('option');
        option.value = c.id;
        option.textContent = `${c.name} · ${c.difficulty}`;
        climateSelect.appendChild(option);
        const btn = document.createElement('button');
        btn.className = 'choice-card' + (c.id === this.setupClimate ? ' active' : '');
        btn.setAttribute('aria-pressed', String(c.id === this.setupClimate));
        btn.dataset.climate = c.id;
        btn.title = c.desc;
        btn.setAttribute('aria-describedby', 'climate-detail');
        const diffCls = c.difficulty.toLowerCase().replace(/ /g, '-');
        btn.innerHTML = `
          <div class="choice-head">
            <span>${c.icon} ${c.name}</span>
            <span class="diff-badge ${diffCls}">${c.difficulty}</span>
          </div>
        `;
        btn.addEventListener('click', () => chooseClimate(c.id));
        climEl.appendChild(btn);
      }
      sizeSelect.value = String(this.setupSize);
      climateSelect.value = this.setupClimate;
      this._updateSetupClimate();
      sizeSelect.addEventListener('change', () => chooseSize(sizeSelect.value));
      climateSelect.addEventListener('change', () => chooseClimate(climateSelect.value));
      document.getElementById('setup-new').addEventListener('click', () => this._setSetupView('new'));
      document.getElementById('setup-saved').addEventListener('click', () => this._setSetupView('saved'));
      document.getElementById('saved-valleys').addEventListener('change', () => this._updateSavedCity());
      document.getElementById('btn-open-valley').addEventListener('click', () => {
        const entry = this._selectedSavedCity();
        if (entry) {
          if (entry.id === this.cityId) this.dialogs.close('setup-modal');
          else this._openCity(entry);
        }
      });
      document.getElementById('btn-delete-valley').addEventListener('click', () => {
        const entry = this._selectedSavedCity();
        if (!entry || entry.id === this.cityId || !confirm(`Delete ${entry.name}? This cannot be undone.`)) return;
        CB.CityStorage.remove(entry.id);
        this._renderSavedCities();
      });

      document.getElementById('btn-close-setup').addEventListener('click', () => this.dialogs.close('setup-modal'));
      document.getElementById('btn-new-name').addEventListener('click', () => this._suggestCityName(true));
      document.getElementById('btn-open-guide-from-setup').addEventListener('click', () => {
        this.dialogs.open('help-modal');
      });
      document.getElementById('btn-launch-valley').addEventListener('click', () => {
        this._saveCity(); // keep the valley that was open
        this.sim.reset({ size: this.setupSize, climate: this.setupClimate });
        this.cityId = CB.CityStorage.newId();
        this.cityName = document.getElementById('valley-name').value.trim() || this._defaultCityName();
        this._saveCity();
        this._refreshCity();
        this.dialogs.close('setup-modal');
        const c = this.sim.getClimate();
        this.showToast(`${c.icon} Created ${this.cityName}: ${this.setupSize}×${this.setupSize} ${c.name} (${c.difficulty})`);
      });
    }

    _updateSetupClimate() {
      const climate = CB.CLIMATES[this.setupClimate];
      document.getElementById('climate-detail').textContent = climate.desc;
      document.getElementById('climate-select').title = climate.desc;
    }

    _setSetupView(view) {
      document.getElementById('new-valley-section').classList.toggle('hidden', view !== 'new');
      document.getElementById('saved-valleys-section').classList.toggle('hidden', view !== 'saved');
      CB.setActiveButtons(document.getElementById('setup-views'), 'button', b => b.id === `setup-${view}`);
    }

    // A generated name that fits the chosen climate and that no saved valley has yet.
    _defaultCityName() {
      const used = new Set(CB.CityStorage.list().map((entry) => entry.name));
      let name = CB.generateValleyName(this.setupClimate);
      for (let tries = 0; used.has(name) && tries < 20; tries++) name = CB.generateValleyName(this.setupClimate);
      return name;
    }

    // Puts a new suggestion in the name field. `suggestedName` remembers it, so a later
    // suggestion replaces it only when the player did not type a name of their own.
    _suggestCityName(force) {
      const field = document.getElementById('valley-name');
      if (!force && field.value.trim() && field.value !== this.suggestedName) return;
      this.suggestedName = field.value = this._defaultCityName();
    }

    // Writes the open valley to browser storage. A valley that the player never opened or
    // started (the map behind the first dialog) gets an entry only when something is built.
    _saveCity() {
      if (!this.cityId) {
        if (!this.sim.grid.some((column) => column.some((cell) => cell.building))) return false;
        this.cityId = CB.CityStorage.newId();
        this.cityName = this._defaultCityName();
      }
      return CB.CityStorage.write(this.cityId, this.cityName, this.sim);
    }

    _openCity(entry) {
      const data = CB.CityStorage.read(entry.id);
      const current = this.sim.serialize();
      this._saveCity();
      if (!data || !this.sim.deserialize(data)) {
        this.sim.deserialize(current);
        this.showToast(`⚠️ ${entry.name} could not be read. Your current valley is still open.`);
        return;
      }
      this.cityId = entry.id;
      this.cityName = entry.name;
      this._refreshCity();
      this.dialogs.close('setup-modal');
      this.showToast(`📂 Opened ${entry.name} (Year ${this.sim.year}, month ${this.sim.month})`);
    }

    _renderSavedCities() {
      const entries = CB.CityStorage.list();
      const listEl = document.getElementById('saved-valleys');
      const selectedId = listEl.value || this.cityId;
      document.getElementById('setup-views').classList.toggle('hidden', entries.length === 0);
      document.getElementById('setup-saved').textContent = `Saved valleys (${entries.length})`;
      listEl.innerHTML = '';
      for (const entry of entries) {
        const option = document.createElement('option');
        option.value = entry.id;
        option.textContent = entry.name + (entry.id === this.cityId ? ' (current)' : '');
        listEl.appendChild(option);
      }
      if (entries.some(entry => entry.id === selectedId)) listEl.value = selectedId;
      this._updateSavedCity();
      if (!entries.length) this._setSetupView('new');
    }

    _selectedSavedCity() {
      return CB.CityStorage.list().find(entry => entry.id === document.getElementById('saved-valleys').value);
    }

    _updateSavedCity() {
      const entry = this._selectedSavedCity();
      const current = entry?.id === this.cityId;
      const detail = document.getElementById('saved-valley-detail');
      const open = document.getElementById('btn-open-valley');
      const remove = document.getElementById('btn-delete-valley');
      open.disabled = !entry;
      open.textContent = current ? 'Continue' : 'Open valley';
      remove.disabled = !entry || current;
      remove.title = current ? 'Open another valley before deleting this one' : 'Delete saved valley';
      detail.textContent = entry
        ? `${(CB.CLIMATES[entry.climate] || CB.CLIMATES.temperate).name} · ${entry.size}×${entry.size} · Year ${entry.year}, month ${entry.month} · ${entry.population.toLocaleString()} residents`
        : '';
      detail.title = entry ? `Saved ${new Date(entry.savedAt).toLocaleString()}` : '';
    }

    _openSetupModal() {
      this._saveCity(); // the list then shows the open valley's current state
      this._renderSavedCities();
      this._setSetupView(CB.CityStorage.list().length ? 'saved' : 'new');
      this._suggestCityName(true);
      this.dialogs.open('setup-modal');
    }

    setSpeed(spd) {
      if (this.simSpeed === 0 && spd > 0) {
        this.sim.clearPausedSnapshots();
      }
      this.simSpeed = spd;
      CB.setActiveButtons(document, '.spd-btn', b => Number(b.dataset.speed) === spd);
      document.getElementById('date-display').classList.toggle('paused', spd === 0 || this.dialogs.isOpen);
    }

    showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => { el.classList.add('hidden'); this._measureViewInsets(); }, Math.max(3200, msg.length * 55));
    }

    _updateHUD() {
      this._renderIncidentKey();
      const s = this.sim.stats;
      const m = this.sim.metrics;
      const e = this.sim.ecology;

      const clim = this.sim.getClimate();
      document.getElementById('date-display').textContent =
        `${this.cityName || 'Unsaved valley'} · Y${this.sim.year} · ${this.sim.getSeasonName()} · ${clim.icon} ${clim.name}`;
      document.getElementById('stat-money').textContent = `$${Math.round(this.sim.money).toLocaleString()}`;

      const netEl = document.getElementById('stat-net');
      netEl.textContent = `${s.netIncome >= 0 ? '+' : ''}$${s.netIncome}/mo`;
      netEl.className = 'stat-sub ' + (s.netIncome >= 0 ? 'pos' : 'neg');

      document.getElementById('stat-pop').textContent = s.population.toLocaleString();
      document.getElementById('stat-jobs').textContent = `${s.jobs.toLocaleString()} jobs`;

      document.getElementById('stat-power').textContent = `${s.powerSupply} / ${s.powerDemand}`;
      document.getElementById('pill-power').classList.toggle('warn', s.powerSupply < s.powerDemand);

      document.getElementById('stat-water').textContent = `${s.waterSupply} / ${s.waterDemand}`;
      document.getElementById('pill-water').classList.toggle('warn', s.waterSupply < s.waterDemand);

      document.getElementById('stat-transit').textContent = `${s.transitShare}%`;
      document.getElementById('stat-parking').textContent = `🅿️ ${s.parkingSupply} / ${s.parkingDemand}`;
      document.getElementById('pill-transit').classList.toggle('warn', s.parkingDemand > s.parkingSupply);
      document.getElementById('pill-transit').title =
        `${s.transitShare}% of commuters ride transit. ${s.parkingSupply} of ${s.parkingDemand} drivers find parking in reach of their block. ` +
        `${s.parkingCapacity} spaces are built` +
        (s.parkingCapacity > s.parkingSupply ? `; ${s.parkingCapacity - s.parkingSupply} of them are too far from the drivers who need one.` : '.');

      // Every score shares one row: bar, value, monthly change and a "why" list.
      const trend = this.sim.trend || {};
      for (const [id, value] of Object.entries({ ...m, ...e })) {
        document.getElementById(`val-${id}`).textContent = value;
        document.getElementById(`bar-${id}`).style.width = `${value}%`;
        const change = trend[id] || 0;
        const trendEl = document.getElementById(`trend-${id}`);
        trendEl.textContent = change > 0 ? `▲${change}` : change < 0 ? `▼${-change}` : '';
        trendEl.className = 'score-trend ' + (change > 0 ? 'pos' : 'neg');
        trendEl.title = change ? `${change > 0 ? '+' : ''}${change} since last month` : '';
        document.getElementById(`why-${id}`).innerHTML = CB.whyListHtml(this.sim.breakdown[id], { total: value });
      }

      // Next milestone: a mark on each pillar bar and one line with the population target.
      const next = CB.MILESTONES.find((ms) => !this.sim.achievedMilestones.includes(ms.id));
      for (const pillar of CB.PILLARS) {
        const mark = document.getElementById(`goal-${pillar.id}`);
        mark.classList.toggle('hidden', !next);
        if (next) {
          mark.style.left = `${next[pillar.id]}%`;
          mark.classList.toggle('met', m[pillar.id] >= next[pillar.id]);
        }
      }
      const nextPop = next ? CB.milestonePop(next, this.sim.size) : 0;
      const nextHeld = next ? (this.sim.milestoneProgress?.[next.id] || 0) : 0;
      const holdNote = next && (next.holdMonths || 1) > 1
        ? ` · hold <strong class="${nextHeld > 0 ? 'pos' : ''}">${nextHeld}/${next.holdMonths} mo</strong>`
        : '';
      document.getElementById('goal-line').innerHTML = next
        ? `🎯 Next: <strong>${next.name}</strong> (+$${next.reward.toLocaleString()}) — reach each mark <span class="goal-mark-key"></span> and <strong class="${s.population >= nextPop ? 'pos' : ''}">${s.population.toLocaleString()} / ${nextPop.toLocaleString()}</strong> residents${holdNote}.`
        : '🏆 Every milestone reached. The valley is yours to tend.';

      // RCI Bars (-100..100 mapped to 6..100%)
      const mapDem = (v) => `${Math.max(6, Math.min(100, Math.round((v + 100) / 2)))}%`;
      const demandNames = { r: 'homes', c: 'shops and offices', i: 'industry' };
      for (const [id, name] of Object.entries(demandNames)) {
        const value = this.sim.demand[id];
        const signed = (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value);
        document.getElementById(`rci-${id}`).style.width = mapDem(value);
        document.getElementById(`rci-${id}-val`).textContent = signed;
        const row = document.querySelector(`.rci-row[data-demand="${id}"]`);
        row.classList.toggle('low', value <= 0);
        row.title = `Demand for ${name}: ${signed} (bar ${mapDem(value)}, scale −100 to +100). ` +
          (value > 0 ? 'Vacant lots of this kind fill.' : 'At 0 or less, vacant lots of this kind stay empty.');
      }

      document.getElementById('eco-canopy').textContent = `${s.canopyPercent}%`;
      document.getElementById('eco-corridor').textContent = `${s.largestCorridor} tiles`;
      document.getElementById('eco-water').textContent = `${s.waterQuality}%`;
      document.getElementById('eco-water-wrap').title =
        `Water quality follows carried pollution. New waste: ${s.farmRunoff.toFixed(2)} units; filtered this month: ${s.runoffTreated.toFixed(2)}. ` +
        'Low water quality lowers Aquatic life and the habitat value of the river.';

      const hintEl = document.getElementById('corridor-hint');
      if (hintEl && this.sim.corridorMeta && this.sim.corridorMeta.length > 0) {
        const best = this.sim.corridorMeta.reduce((a, b) => (b.size > a.size ? b : a), this.sim.corridorMeta[0]);
        const kindLabels = {
          water: 'River', old_forest: 'Old Forest', forest: 'Forest',
          meadow: 'Meadow', park: 'Park', wetland: 'Wetland',
          botanical: 'Botanical', corridor: 'Green Ave',
        };
        const biomeNames = best.kinds.map((k) => kindLabels[k] || k).join(' · ');
        hintEl.innerHTML = `<strong>+${best.bonusPct}% corridor bonus</strong> (${biomeNames}). Link more biome types with <strong>Green Avenues</strong> — normal roads split habitats!`;
      }

      // Advisor
      const briefing = this.sim.advisors.history.find(report => !report.resolved);
      document.getElementById('advisor-text').textContent = briefing ? briefing.action : this.sim.advisorTip;
      document.getElementById('advisor-bar').classList.toggle('urgent', Boolean(this.sim.advisorUrgent));
      this.advisorPanel.updateSummary();
      const forecast = this.sim.getForecast();
      const forecastEl = document.getElementById('forecast');
      forecastEl.classList.toggle('hidden', !forecast);
      forecastEl.classList.toggle('active', Boolean(forecast?.active));
      if (forecast) {
        forecastEl.textContent = `${forecast.icon} ${forecast.name}${forecast.active ? ' now' : ' ahead'}`;
        forecastEl.title = `${forecast.active ? 'Active this season' : 'Forecast for this year'}. ${forecast.advice}`;
      }

      if (this.inspectedTile) {
        this._inspectTile(this.inspectedTile);
      }
      this._updateOverlayReadout(this.renderer.hoverTile || this.inspectedTile);
    }

    _syncBudgetModal() {
      const s = this.sim.stats;
      for (const tax of CB.TAX_RULES) {
        document.getElementById(`tax-${tax.id}`).value = this.sim.taxes[tax.id];
        document.getElementById(`tax-${tax.id}-val`).textContent = `${this.sim.taxes[tax.id]}%`;
      }
      for (const policy of CB.POLICIES) {
        document.getElementById(`policy-${policy.id}`).checked = this.sim.policies[policy.id];
        document.getElementById(`policy-cost-${policy.id}`).textContent = `$${CB.policyMonthlyCost(policy, s.population, s.jobs)}/mo`;
      }

      document.getElementById('bud-tax').textContent = `+$${s.taxIncome}`;
      document.getElementById('bud-farm').textContent = `+$${s.farmIncome}`;
      document.getElementById('bud-lodge').textContent = `+$${s.lodgeIncome}`;
      document.getElementById('bud-lodge-row').classList.toggle('hidden', s.lodgeCount === 0);
      document.getElementById('bud-aid').textContent = `+$${s.aidIncome}`;
      document.getElementById('bud-aid-row').classList.toggle('hidden', s.aidIncome === 0);
      const A = CB.ECONOMY.aid;
      const L = CB.ECONOMY.lodge;
      const lodgeNote = s.lodgeCount > 0
        ? `Lodges: ${s.lodgesFilled.toFixed(1)} of ${s.lodgeCount} are full. Each needs ${L.wildTilesPerLodge} connected wild tiles beside it; income follows their biodiversity. Parks and Green Avenues add trail capacity and protect the reserve from crowds. `
        : '';
      document.getElementById('bud-farm-note').textContent = lodgeNote +
        `Farms can grow $${s.farmCapacity} of produce a month; your residents buy up to $${s.farmDemand} ($${CB.ECONOMY.produceDemandPerCitizen} each). ` +
        `Regional aid: when the treasury is under $${A.treasuryBelow}, the base budget is in deficit, and no ordinances are active, the region lifts the monthly balance to +$${A.minimumNet} (at most $${A.maxMonthly}).`;
      document.getElementById('bud-upkeep').textContent = `-$${s.upkeepCost}`;
      document.getElementById('bud-services').textContent = `-$${s.serviceCost}`;
      const [citizenRates, jobRates] = [CB.ECONOMY.servicesPerCitizen, CB.ECONOMY.servicesPerJob]
        .map((rates) => rates.map((rate) => `$${rate}`).join(' / '));
      document.getElementById('bud-services-note').textContent =
        `Health, education & sanitation each month, by building level 1 / 2 / 3: ${citizenRates} per resident and ${jobRates} per job. A level 2 or 3 block with transit access under ${CB.ECONOMY.denseTransitNeed} costs ${CB.ECONOMY.denseNoTransitServiceMult} times as much (${s.denseNoTransit} blocks now), and smog raises health costs by up to ${Math.round(CB.ECONOMY.smogServiceMax * 100)}%.`;
      document.getElementById('bud-tax-note').textContent =
        `Each point above the default rate lowers happiness and demand. At ${CB.ECONOMY.highTaxRate}% or more, occupants start to leave. Tax income rises with land value and Nature, while parking shortages cut business taxes by up to ${Math.round(CB.ECONOMY.congestionTaxMaxPenalty * 100)}%.`;
      document.getElementById('bud-policy').textContent = `-$${s.policyCost}`;
      const LN = CB.LOAN;
      const wear = CB.AGING, crews = this.sim.maintenance;
      document.getElementById('maintenance').value = crews;
      document.getElementById('maintenance-val').textContent = `${crews}%`;
      document.getElementById('maintenance-note').textContent =
        `Power, water, service, transit and parking buildings cost ${Math.round(wear.upkeepPerYear * 100)}% more upkeep for each year after year ${wear.graceYears}, up to ×${wear.maxMult}. ` +
        `At ${crews}% they age ${Math.round(wear.maintenanceAgingCut * crews)}% slower for $${s.maintenanceCost}/mo. A town below ${wear.fullUsePopulation.toLocaleString()} residents wears them slower. Rebuilding also starts the wear again, but removal of a worn building costs up to ${wear.disposalMonths} months of its upkeep.`;
      document.getElementById('bud-maintenance').textContent = `-$${s.maintenanceCost}`;
      document.getElementById('bud-maintenance-row').classList.toggle('hidden', !s.maintenanceCost);
      document.getElementById('bud-aging').textContent = `-$${s.agingCost}`;
      document.getElementById('bud-aging-row').classList.toggle('hidden', !s.agingCost);
      document.getElementById('bud-interest').textContent = `-$${s.loanInterest}`;
      document.getElementById('bud-interest-row').classList.toggle('hidden', s.loanInterest === 0);
      document.getElementById('bud-loan').textContent = `$${s.loan.toLocaleString()} of $${s.loanLimit.toLocaleString()}`;
      document.getElementById('btn-loan-take').textContent = `Borrow $${LN.step}`;
      document.getElementById('btn-loan-take').disabled = s.loan + LN.step > s.loanLimit;
      document.getElementById('btn-loan-repay').textContent = `Repay $${Math.min(LN.step, s.loan) || LN.step}`;
      document.getElementById('btn-loan-repay').disabled = s.loan === 0 || this.sim.money < Math.min(LN.step, s.loan);
      document.getElementById('bud-loan-note').textContent =
        `Interest is ${LN.monthlyInterest * 100}% of the debt each month. The limit is $${LN.baseLimit.toLocaleString()} plus $${LN.limitPerResident} per resident. ` +
        'A treasury below zero at the end of a month becomes debt. At the limit the bank closes all ordinances.';
      const net = document.getElementById('bud-net');
      net.textContent = `${s.netIncome >= 0 ? '+' : ''}$${s.netIncome}`;
      net.className = s.netIncome >= 0 ? 'pos' : 'neg';

      // Milestones
      const mList = document.getElementById('milestones-list');
      mList.innerHTML = '';
      for (const m of CB.MILESTONES) {
        const done = this.sim.achievedMilestones.includes(m.id);
        const held = this.sim.milestoneProgress?.[m.id] || 0;
        const needPop = CB.milestonePop(m, this.sim.size);
        const holdText = (m.holdMonths || 1) > 1
          ? ` · Hold ${done ? `${m.holdMonths} mo` : `${held}/${m.holdMonths} mo`}`
          : '';
        const div = document.createElement('div');
        div.className = 'milestone-item' + (done ? ' done' : '');
        div.innerHTML = `
          <strong>${done ? '✅' : '🎯'} ${m.name}</strong> (+$${m.reward.toLocaleString()})
          <small>Residents ≥ ${needPop.toLocaleString()} · Neighbors ≥ ${m.citizens} · Businesses ≥ ${m.companies} · Nature ≥ ${m.organic}${holdText}</small>
        `;
        mList.appendChild(div);
      }
    }

    _loop(now) {
      const dt = Math.min(0.1, (now - this._lastFrame) / 1000);
      this._lastFrame = now;

      // Keyboard smooth panning & smooth Q/E rotation in Perspective mode
      const panSpeed = (18 / this.renderer.zoom) * dt;
      if (this.keys.has('w') || this.keys.has('arrowup')) this.renderer.panBy(0, -panSpeed);
      if (this.keys.has('s') || this.keys.has('arrowdown')) this.renderer.panBy(0, panSpeed);
      if (this.keys.has('a') || this.keys.has('arrowleft')) this.renderer.panBy(-panSpeed, 0);
      if (this.keys.has('d') || this.keys.has('arrowright')) this.renderer.panBy(panSpeed, 0);
      if (this.renderer.cameraMode === 'persp') {
        const rotSpeed = 1.65 * dt;
        if (this.keys.has('q')) this.renderer.rotateBy(-rotSpeed);
        if (this.keys.has('e')) this.renderer.rotateBy(rotSpeed);
      }

      // Simulation stepping
      if (this.simSpeed > 0 && !this.dialogs.isOpen && !document.hidden) {
        this.simAccum += dt * this.simSpeed;
        if (this.simAccum >= this.monthInterval) {
          this.simAccum -= this.monthInterval;
          this.sim.stepMonth();
          this._saveCity(); // autosave every game month
          this.renderer.syncSimulation(this.sim);
          this._updateHUD();
          if (this.sim.recentNotification) {
            this.showToast(`${this.sim.recentNotification.title} — ${this.sim.recentNotification.body}`);
            this.sim.recentNotification = null;
            this._renderToolPalette(); // a milestone can unlock buildings
          }
        }
      }

      // Traffic follows the game clock: it stops when paused and speeds up at 2× and 4×.
      if (this.simSpeed > 0 && !document.hidden && !this.isPainting && !this.isPanning) this.advisorPanel.maybeBrief();
      this.renderer.render(dt, this.dialogs.isOpen ? 0 : dt * this.simSpeed);
      requestAnimationFrame((t) => this._loop(t));
    }
  }

  CB.GameController = GameController;
  window.addEventListener('DOMContentLoaded', () => {
    CB.game = new GameController();
  });
})(window.CityBuilder);
