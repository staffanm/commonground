// Controller contract checks with small DOM doubles. Layout/focus trapping are covered
// by the optional Chrome suite, not by these doubles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CB } = require('./helpers.cjs');
require('../js/advisor-panel.js');

function screen() {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const elements = new Map(), events = new Map();
  for (const match of html.matchAll(/<([a-z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
    const attrs = Object.fromEntries([...match[2].matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    const classes = new Set((attrs.class || '').split(/\s+/));
    elements.set(match[3], {
      id: match[3], tagName: match[1].toUpperCase(), attrs, dataset: {}, innerHTML: '', textContent: '', checked: true,
      classList: {
        contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c),
        toggle(c, force) { const add = force === undefined ? !classes.has(c) : force; if (add) classes.add(c); else classes.delete(c); },
      },
      style: {setProperty() {}},
      addEventListener(type, action) {events.set(`${this.id}:${type}`, action);},
      setAttribute(key, value) {attrs[key] = value;},
      getAttribute(key) {return attrs[key];},
      querySelector() {return {focus() {}};},
    });
  }
  const documentBefore = global.document;
  global.document = {getElementById: id => elements.get(id) || null};
  let city = new CB.CitySimulation({size:12,seed:42});
  Object.assign(city.grid[4][4], {building:'residential',level:1,terrain:'grass'});
  city.recomputeFields();city.month++;city.advisors.review(city);
  let panel, saves = 0, mapped = null, budget = 0;
  const dialogs = {
    get isOpen() {return ['advisor-modal', 'council-modal'].some(id => !elements.get(id).classList.contains('hidden'));},
    open(id) {elements.get(id).classList.remove('hidden');panel.onDialogChange();},
    close(id) {elements.get(id).classList.add('hidden');panel.onDialogChange();},
  };
  panel = new CB.AdvisorPanel({getCity:()=>city,dialogs,save:()=>{saves++;},focusMap:r=>{mapped=r;},openBudget:()=>{budget++;}});
  panel.reset();
  return {panel, city, elements, dialogs,
    get saves() {return saves;}, get mapped() {return mapped;}, get budget() {return budget;},
    fire(id, type='click', target={}) {events.get(`${id}:${type}`)?.({target});},
    replace(next) {city=next;panel.reset();},
    restore() {global.document = documentBefore;},
  };
}

test('briefing renders the selected advisor, evidence and action against real HTML ids', () => {
  const ui = screen();
  try {
    const power = ui.city.advisors.history.find(r=>r.key==='power');
    ui.panel.openReport(power.id);
    assert.equal(ui.elements.get('advisor-modal-title').textContent, power.title);
    assert.equal(ui.elements.get('advisor-message').textContent, power.message);
    assert.equal(ui.elements.get('advisor-recommendation').textContent, power.action);
    assert.ok(ui.elements.get('advisor-portrait').innerHTML.includes('data-advisor="energy"'));
    assert.match(ui.elements.get('btn-advisor-map').textContent, /Inspect site/);
    assert.equal(power.read, true);
    assert.equal(ui.saves, 1);
  } finally {ui.restore();}
});

test('automatic briefing respects existing dialogs and saved opt-out', () => {
  const ui = screen();
  try {
    ui.panel.openCouncil();
    ui.panel.maybeBrief();
    assert.equal(ui.elements.get('advisor-modal').classList.contains('hidden'), true);
    ui.dialogs.close('council-modal');
    ui.city.advisors.autoBriefings = false;
    ui.panel.maybeBrief();
    assert.equal(ui.elements.get('advisor-modal').classList.contains('hidden'), true);
    ui.city.advisors.autoBriefings = true;
    ui.panel.maybeBrief();
    assert.equal(ui.elements.get('advisor-modal').classList.contains('hidden'), false);
    assert.equal(ui.city.advisors.lastPopupMonth, ui.city.advisors.lastReviewMonth);
  } finally {ui.restore();}
});

test('map and budget actions leave the report and council before navigating', () => {
  const ui = screen();
  try {
    const power = ui.city.advisors.history.find(r=>r.key==='power');
    ui.panel.openCouncil();ui.panel.openReport(power.id);
    ui.fire('btn-advisor-map');
    assert.equal(ui.dialogs.isOpen, false);
    assert.equal(ui.mapped.id, power.id);
    assert.equal(ui.mapped.overlay, 'utilities');
    ui.city.money = 10;ui.city.stats.netIncome = -100;ui.city.month++;
    ui.city.advisors.review(ui.city);
    const budget = ui.city.advisors.history.find(r=>r.key==='budget');
    ui.panel.openReport(budget.id);ui.fire('btn-advisor-map');
    assert.equal(ui.budget, 1);
  } finally {ui.restore();}
});

test('roster, report text and evidence remain safe text when a save contains markup', () => {
  const ui = screen();
  try {
    const power = ui.city.advisors.history.find(r=>r.key==='power');
    power.title = '<img src=x onerror=alert(1)>';
    power.evidence = ['<script>alert(1)</script>'];
    ui.panel.renderCouncil();
    assert.match(ui.elements.get('council-reports').innerHTML, /&lt;img/);
    assert.doesNotMatch(ui.elements.get('council-reports').innerHTML, /<img|<script/);
    ui.panel.openReport(power.id);
    assert.equal(ui.elements.get('advisor-modal-title').textContent, power.title);
    assert.match(ui.elements.get('advisor-evidence').innerHTML, /&lt;script&gt;/);
  } finally {ui.restore();}
});

test('switching valleys resets filtered reports and portraits to the new climate and seed', () => {
  const ui = screen();
  try {
    ui.panel.filter='energy';
    const first = ui.panel.portrait('energy');
    const next = new CB.CitySimulation({size:12,seed:73,climate:'polar'});
    ui.replace(next);
    assert.equal(ui.panel.filter, null);
    assert.notEqual(ui.panel.portrait('energy'), first);
    assert.match(ui.panel.portrait('energy'), /data-climate="polar"/);
    assert.equal(ui.elements.get('council-count').classList.contains('hidden'), true);
  } finally {ui.restore();}
});
