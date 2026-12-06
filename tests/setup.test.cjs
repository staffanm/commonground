const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CB } = require('./helpers.cjs');
const previousListener = global.addEventListener;
global.addEventListener = () => {};
require('../js/main.js');
global.addEventListener = previousListener;

function screen(run) {
  const before = global.document, oldList = CB.CityStorage.list, oldRemove = CB.CityStorage.remove;
  const oldConfirm = global.confirm;
  function element(tag = 'div', classes = '') {
    const active = new Set(classes.split(/\s+/));
    return {
      tagName: tag.toUpperCase(), children: [], events: {}, attrs: {}, dataset: {}, value: '',
      classList: {
        contains: name => active.has(name),
        toggle(name, enabled) { if (enabled) active.add(name); else active.delete(name); },
      },
      set innerHTML(value) { this.children = []; this.value = ''; },
      appendChild(child) {
        this.children.push(child);
        if (this.tagName === 'SELECT' && this.children.length === 1) this.value = child.value;
      },
      setAttribute(key, value) { this.attrs[key] = value; },
      addEventListener(type, fn) { this.events[type] = fn; },
      querySelectorAll(selector) {
        return this.children.filter(child => selector === 'button' || child.className?.includes(selector.slice(1)));
      },
    };
  }
  const elements = new Map();
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  for (const match of html.matchAll(/<([a-z0-9-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
    const el = element(match[1], match[2].match(/class="([^"]*)"/)?.[1]);
    el.id = match[3];
    elements.set(el.id, el);
  }
  for (const id of ['setup-new', 'setup-saved']) elements.get('setup-views').appendChild(elements.get(id));
  global.document = { getElementById: id => elements.get(id), createElement: element };
  let entries = [], opened, closed, confirmed = 0;
  CB.CityStorage.list = () => entries;
  CB.CityStorage.remove = id => { entries = entries.filter(entry => entry.id !== id); };
  global.confirm = () => { confirmed++; return true; };
  const game = Object.assign(Object.create(CB.GameController.prototype), {
    setupSize: 34, setupClimate: 'temperate', cityId: 'current',
    dialogs: { open() {}, close: id => { closed = id; } },
    _saveCity() {}, _openCity: entry => { opened = entry.id; },
  });
  const get = id => elements.get(id);
  game._initSetupModal();
  try {
    run({ game, get, fire: (id, type = 'click') => get(id).events[type](),
      save(count) {
        entries = Array.from({ length: count }, (_, i) => ({
          id: i ? `save-${i}` : 'current', name: i ? `<Valley ${i}>` : 'Current valley',
          climate: 'polar', size: 44, year: 2, month: 5, population: 120, savedAt: '2026-12-05',
        }));
        game._renderSavedCities();
      },
      get opened() { return opened; }, get closed() { return closed; },
      get confirmed() { return confirmed; }, get count() { return entries.length; },
    });
  } finally {
    global.document = before;
    global.confirm = oldConfirm;
    CB.CityStorage.list = oldList;
    CB.CityStorage.remove = oldRemove;
  }
}

test('compact selects and desktop cards share size, climate and custom valley name', () => screen(ui => {
  ui.get('valley-name').value = 'My town';
  ui.get('size-select').value = '44';
  ui.fire('size-select', 'change');
  assert.equal(ui.game.setupSize, 44);
  assert.equal(ui.get('size-picker').children[2].attrs['aria-pressed'], 'true');
  ui.get('size-picker').children[0].events.click();
  assert.equal(ui.get('size-select').value, '24');
  for (const climate of Object.keys(CB.CLIMATES)) {
    ui.get('climate-select').value = climate;
    ui.fire('climate-select', 'change');
    assert.equal(ui.game.setupClimate, climate);
    assert.equal(ui.get('climate-detail').textContent, CB.CLIMATES[climate].desc);
    assert.equal(ui.get('valley-name').value, 'My town');
    const card = ui.get('climate-picker').children.find(card => card.dataset.climate === climate);
    assert.equal(card.attrs['aria-pressed'], 'true');
  }
  ui.get('climate-picker').children[0].events.click();
  assert.equal(ui.get('climate-select').value, 'mediterranean');
}));

test('saved games use a bounded selector and switch views without losing the new name', () => screen(ui => {
  ui.save(100);
  assert.equal(ui.get('saved-valleys').children.length, 100);
  assert.ok(ui.get('saved-valleys').children.every(option => option.tagName === 'OPTION'));
  ui.get('valley-name').value = 'Next town';
  ui.fire('setup-saved');
  assert.ok(ui.get('new-valley-section').classList.contains('hidden'));
  assert.ok(!ui.get('saved-valleys-section').classList.contains('hidden'));
  assert.equal(ui.get('btn-open-valley').textContent, 'Continue');
  assert.equal(ui.get('btn-delete-valley').disabled, true);
  ui.get('saved-valleys').value = 'save-99';
  ui.fire('saved-valleys', 'change');
  assert.equal(ui.get('btn-open-valley').textContent, 'Open valley');
  assert.equal(ui.get('btn-delete-valley').disabled, false);
  ui.fire('btn-open-valley');
  assert.equal(ui.opened, 'save-99');
  ui.fire('setup-new');
  assert.equal(ui.get('valley-name').value, 'Next town');
}));

test('continue and delete keep the current-save protection and confirmation', () => screen(ui => {
  ui.save(2);
  ui.fire('btn-open-valley');
  assert.equal(ui.closed, 'setup-modal');
  ui.fire('btn-delete-valley');
  assert.equal(ui.confirmed, 0);
  assert.equal(ui.count, 2);
  ui.get('saved-valleys').value = 'save-1';
  ui.fire('saved-valleys', 'change');
  ui.fire('btn-delete-valley');
  assert.equal(ui.confirmed, 1);
  assert.equal(ui.count, 1);
  ui.save(0);
  assert.ok(ui.get('setup-views').classList.contains('hidden'));
  assert.ok(!ui.get('new-valley-section').classList.contains('hidden'));
  assert.ok(ui.get('saved-valleys-section').classList.contains('hidden'));
}));
