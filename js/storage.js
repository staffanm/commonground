window.CityBuilder = window.CityBuilder || {};

// Saved valleys in browser storage. One key holds the list of valleys (name, date, size);
// each valley's data has its own key. Every method survives missing or full storage.
(function (CB) {
  const INDEX_KEY = 'common_ground_valleys';
  const DATA_KEY = (id) => `common_ground_valley_${id}`;

  function readIndex() {
    try {
      const list = JSON.parse(localStorage.getItem(INDEX_KEY));
      return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.id === 'string') : [];
    } catch {
      return [];
    }
  }

  CB.CityStorage = {
    // Saved valleys, most recently saved first.
    list() {
      return readIndex().sort((a, b) => b.savedAt - a.savedAt);
    },
    newId() {
      return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    },
    read(id) {
      try {
        return localStorage.getItem(DATA_KEY(id));
      } catch {
        return null;
      }
    },
    write(id, name, simulation) {
      try {
        localStorage.setItem(DATA_KEY(id), simulation.serialize());
        const entry = {
          id,
          name,
          savedAt: Date.now(),
          year: simulation.year,
          month: simulation.month,
          population: simulation.stats.population,
          climate: simulation.climateId,
          size: simulation.size,
        };
        localStorage.setItem(INDEX_KEY, JSON.stringify([entry, ...readIndex().filter((e) => e.id !== id)]));
        return true;
      } catch {
        return false;
      }
    },
    remove(id) {
      try {
        localStorage.removeItem(DATA_KEY(id));
        localStorage.setItem(INDEX_KEY, JSON.stringify(readIndex().filter((e) => e.id !== id)));
        return true;
      } catch {
        return false;
      }
    },
  };
})(window.CityBuilder);
