/**
 * eFootball Managers App
 * Handles filtering, sorting, and rendering of manager cards
 */

const PLAYSTYLE_LABELS = {
  possessionGame: 'Possession Game',
  longBallCounter: 'Long Ball Counter',
  quickCounter: 'Quick Counter',
  longBall: 'Long Ball',
  outWide: 'Out Wide',
  overload: 'Overload'
};

// Row order of the compare view: same order as the cards and the sort dropdown.
const PLAYSTYLE_KEYS = ['possessionGame', 'quickCounter', 'longBallCounter', 'outWide', 'longBall', 'overload'];

const COMPARE_MAX = 3;

/**
 * Format release date for display
 */
function formatReleaseDate(dateString) {
  if (!dateString) return 'Unknown';
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

/**
 * Short release date ("Oct 2025"), used where space is tight. Several managers
 * share a name (one per release), so the date is what tells them apart.
 */
function formatShortDate(dateString) {
  if (!dateString) return 'Unknown';
  return new Date(dateString).toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
}

let managers = [];
let managersById = new Map();
let filteredManagers = [];
// Ids of the managers selected for comparison, in selection order. Resolved against
// all managers (not the filtered list), so filters never drop a selection.
let compareIds = [];

/**
 * Resolve a manager's link-up play name references against the shared
 * definitions in data/link-up-plays.json.
 */
function resolveLinkUpPlays(manager, playIndex) {
  const names = Array.isArray(manager.linkUpPlays) ? manager.linkUpPlays : [];
  const linkUpPlays = [];
  for (const name of names) {
    const play = playIndex.get(name);
    if (!play) {
      console.warn(`Link-up play "${name}" not found in data/link-up-plays.json (manager: ${manager.name})`);
      continue;
    }
    linkUpPlays.push(play);
  }
  return { ...manager, linkUpPlays };
}

// DOM Elements
const elements = {
  grid: document.getElementById('managers-grid'),
  count: document.getElementById('managers-count'),
  empty: document.getElementById('managers-empty'),
  search: document.getElementById('search'),
  sortBy: document.getElementById('sort-by'),
  playstyleCheckboxes: document.querySelectorAll('.playstyle-checkbox'),
  boosterFilter: document.getElementById('booster-filter'),
  linkupFilter: document.getElementById('linkup-filter'),
  resetBtn: document.getElementById('reset-filters'),
  compareBar: document.getElementById('compare-bar'),
  compareSlots: document.getElementById('compare-bar-slots'),
  compareHint: document.getElementById('compare-bar-hint'),
  compareClear: document.getElementById('compare-clear'),
  compareOpen: document.getElementById('compare-open'),
  compareDialog: document.getElementById('compare-dialog'),
  compareDialogBody: document.getElementById('compare-dialog-body'),
  compareDialogClose: document.getElementById('compare-dialog-close')
};

/**
 * Fetch JSON from a path, failing on non-2xx responses
 */
async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

/**
 * Fetch managers and the shared link-up play definitions
 */
async function loadManagers() {
  try {
    const [managersData, playDefinitions] = await Promise.all([
      fetchJson('data/managers.json'),
      fetchJson('data/link-up-plays.json')
    ]);
    const playIndex = new Map(
      Object.entries(playDefinitions).map(([name, play]) => [name, { name, ...play }])
    );
    managers = managersData.map(manager => resolveLinkUpPlays(manager, playIndex));
    managersById = new Map(managers.map(manager => [manager.id, manager]));
    populateBoosterFilter();
    populateLinkupFilter();
    // Restore a shared comparison (#compare=id1,id2) before the first render,
    // so the cards come out already selected.
    compareIds = readCompareHash();
    applyFilters();
    renderCompareBar();
    if (compareIds.length >= 2) openCompareDialog();
  } catch (error) {
    console.error('Failed to load managers:', error);
    elements.empty.hidden = false;
    elements.empty.querySelector('p').textContent = 'Failed to load manager data.';
  }
}

/**
 * Populate booster filter dropdown with unique booster stats
 */
function populateBoosterFilter() {
  const boosters = new Set();
  managers.forEach(manager => {
    manager.boosterEffects.forEach(effect => {
      boosters.add(effect.stat);
    });
  });

  const sortedBoosters = Array.from(boosters).sort();
  sortedBoosters.forEach(booster => {
    const option = document.createElement('option');
    option.value = booster;
    option.textContent = booster;
    elements.boosterFilter.appendChild(option);
  });
}

/**
 * Populate link-up play filter dropdown with unique link-up play names
 */
function populateLinkupFilter() {
  const linkups = new Set();
  managers.forEach(manager => {
    manager.linkUpPlays.forEach(linkup => {
      if (linkup.name) linkups.add(linkup.name);
    });
  });

  const sortedLinkups = Array.from(linkups).sort();
  sortedLinkups.forEach(linkup => {
    const option = document.createElement('option');
    option.value = linkup;
    option.textContent = linkup;
    elements.linkupFilter.appendChild(option);
  });
}

/**
 * Apply all filters and sorting to managers
 */
function applyFilters() {
  const searchTerm = elements.search.value.toLowerCase().trim();
  const sortBy = elements.sortBy.value;
  const selectedPlaystyles = Array.from(elements.playstyleCheckboxes)
    .filter(cb => cb.checked)
    .map(cb => cb.value);
  const boosterFilter = elements.boosterFilter.value;
  const linkupFilter = elements.linkupFilter.value;

  // Filter
  filteredManagers = managers.filter(manager => {
    // Search filter
    if (searchTerm && !manager.name.toLowerCase().includes(searchTerm)) {
      return false;
    }

    // Playstyle checkbox filter (80+)
    if (selectedPlaystyles.length > 0) {
      const hasAllSelectedPlaystyles = selectedPlaystyles.every(
        playstyle => manager.teamPlaystyleProficiency[playstyle] >= 80
      );
      if (!hasAllSelectedPlaystyles) {
        return false;
      }
    }

    // Booster filter
    if (boosterFilter) {
      const hasBooster = manager.boosterEffects.some(e => e.stat === boosterFilter);
      if (!hasBooster) {
        return false;
      }
    }

    // Link-up play filter
    if (linkupFilter) {
      const linkupCount = manager.linkUpPlays.length;
      if (linkupFilter === 'none') {
        if (linkupCount > 0) return false;
      } else if (linkupFilter === 'has-linkup') {
        if (linkupCount === 0) return false;
      } else if (linkupFilter === 'multiple') {
        if (linkupCount < 2) return false;
      } else if (!manager.linkUpPlays.some(l => l.name === linkupFilter)) {
        return false;
      }
    }

    return true;
  });

  // Sort
  filteredManagers.sort((a, b) => {
    if (sortBy === 'name') {
      return a.name.localeCompare(b.name);
    } else if (sortBy === 'name-desc') {
      return b.name.localeCompare(a.name);
    } else if (sortBy === 'releaseDate' || sortBy === 'releaseDate-desc') {
      // Handle null release dates - treat as oldest (far past)
      const dateA = a.releaseDate ? new Date(a.releaseDate) : new Date(0);
      const dateB = b.releaseDate ? new Date(b.releaseDate) : new Date(0);
      return sortBy === 'releaseDate-desc' ? dateB - dateA : dateA - dateB;
    } else {
      // Sort by playstyle value (descending), N/A values last
      const valueA = a.teamPlaystyleProficiency[sortBy] ?? -1;
      const valueB = b.teamPlaystyleProficiency[sortBy] ?? -1;
      return valueB - valueA;
    }
  });

  renderManagers();
}

/**
 * Render manager cards to the grid
 */
function renderManagers() {
  elements.count.textContent = `${filteredManagers.length} manager${filteredManagers.length !== 1 ? 's' : ''}`;

  if (filteredManagers.length === 0) {
    elements.grid.innerHTML = '';
    elements.empty.hidden = false;
    return;
  }

  elements.empty.hidden = true;
  elements.grid.innerHTML = filteredManagers.map(createManagerCard).join('');
}

/**
 * Create HTML for a manager card
 */
function createManagerCard(manager) {
  const boostersHtml = manager.boosterEffects
    .map(e => `<span class="card__booster">${e.stat} ${e.value}</span>`)
    .join('');

  const playstylesHtml = Object.entries(manager.teamPlaystyleProficiency)
    .map(([key, value]) => createPlaystyleBar(PLAYSTYLE_LABELS[key], value))
    .join('');

  const linkupCount = manager.linkUpPlays.length;
  const linkupTitle = `Link-Up Play${linkupCount > 1 ? 's' : ''}`;
  const linkupHtml = linkupCount > 0
    ? `<div class="linkups">${manager.linkUpPlays.map(createLinkupHtml).join('')}</div>`
    : '<div class="linkup--none">No Link-Up Play</div>';

  const releaseDateHtml = `<div class="card__release-date">Released: ${formatReleaseDate(manager.releaseDate)}</div>`;

  const selected = compareIds.includes(manager.id);
  const compareFull = !selected && compareIds.length >= COMPARE_MAX;

  return `
    <article class="card${selected ? ' card--selected' : ''}" data-manager-id="${manager.id}">
      <button
        type="button"
        class="card__compare"
        data-compare-toggle
        aria-pressed="${selected}"
        aria-disabled="${compareFull}"
        aria-label="Compare ${manager.name}, released ${formatReleaseDate(manager.releaseDate)}"
        title="${compareToggleTitle(selected, compareFull)}"
      >
        <svg class="card__compare-icon card__compare-icon--add" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        <svg class="card__compare-icon card__compare-icon--added" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
      </button>
      <header class="card__header">
        <img src="${manager.photo}" alt="${manager.name}" class="card__photo" loading="lazy">
        <div class="card__info">
          <h3 class="card__name">${manager.name}</h3>
          ${releaseDateHtml}
          <div class="card__boosters">${boostersHtml}</div>
        </div>
      </header>

      <section class="card__section">
        <h4 class="card__section-title">Team Playstyle Proficiency</h4>
        ${playstylesHtml}
      </section>

      <section class="card__section">
        <h4 class="card__section-title">${linkupTitle}</h4>
        ${linkupHtml}
      </section>
    </article>
  `;
}

/**
 * Colour tier of a playstyle bar
 */
function playstyleFillClass(value) {
  if (value >= 90) return 'playstyle__fill--elite';
  if (value >= 80) return 'playstyle__fill--high';
  if (value >= 70) return 'playstyle__fill--medium';
  return 'playstyle__fill--low';
}

/**
 * Create HTML for a playstyle progress bar
 */
function createPlaystyleBar(name, value) {
  // Playstyles introduced after a manager's release have no rating yet
  if (value === null || value === undefined) {
    return `
      <div class="playstyle playstyle--na">
        <div class="playstyle__header">
          <span class="playstyle__name">${name}</span>
          <span class="playstyle__value">N/A</span>
        </div>
        <div class="playstyle__bar"></div>
      </div>
    `;
  }

  return `
    <div class="playstyle">
      <div class="playstyle__header">
        <span class="playstyle__name">${name}</span>
        <span class="playstyle__value">${value}</span>
      </div>
      <div class="playstyle__bar">
        <div class="playstyle__fill ${playstyleFillClass(value)}" style="width: ${value}%"></div>
      </div>
    </div>
  `;
}

/**
 * Create HTML for link-up play section
 */
function createLinkupHtml(linkup) {
  return `
    <div class="linkup">
      <div class="linkup__name">${linkup.name}</div>
      <div class="linkup__roles">
        <div class="linkup__role">
          <div class="linkup__role-title">Center Piece</div>
          <div class="linkup__role-style">${linkup.centerPiece.playingStyle}</div>
          <div class="linkup__role-positions">
            ${linkup.centerPiece.positions.map(p => `<span class="linkup__position">${p}</span>`).join('')}
          </div>
        </div>
        <div class="linkup__role">
          <div class="linkup__role-title">Key Man</div>
          <div class="linkup__role-style">${linkup.keyMan.playingStyle}</div>
          <div class="linkup__role-positions">
            ${linkup.keyMan.positions.map(p => `<span class="linkup__position">${p}</span>`).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Reset all filters to default values
 */
function resetFilters() {
  // Focus first: iOS Safari only raises the keyboard when focus() runs
  // inside the user gesture, and before the grid re-render.
  elements.search.focus();
  elements.search.value = '';
  elements.sortBy.value = 'releaseDate-desc';
  elements.playstyleCheckboxes.forEach(cb => cb.checked = false);
  elements.boosterFilter.value = '';
  elements.linkupFilter.value = '';
  applyFilters();
}

/* ---------------------------------------------------------------------------
 * Compare
 * ------------------------------------------------------------------------- */

function compareToggleTitle(selected, compareFull) {
  if (selected) return 'Remove from comparison';
  if (compareFull) return `You can compare up to ${COMPARE_MAX} managers`;
  return 'Add to comparison';
}

/**
 * Read the selection from a shared link (#compare=id1,id2), dropping unknown ids
 */
function readCompareHash() {
  const match = window.location.hash.match(/^#compare=(.*)$/);
  if (!match) return [];
  const ids = decodeURIComponent(match[1]).split(',').filter(id => managersById.has(id));
  return [...new Set(ids)].slice(0, COMPARE_MAX);
}

/**
 * Mirror the selection in the URL so a comparison can be shared as a link
 */
function writeCompareHash() {
  const { pathname, search } = window.location;
  const hash = compareIds.length > 0 ? `#compare=${compareIds.join(',')}` : '';
  history.replaceState(null, '', `${pathname}${search}${hash}`);
}

/**
 * Replace the selection and refresh every view of it
 */
function setCompareIds(ids) {
  compareIds = ids;
  updateCardToggles();
  renderCompareBar();
  writeCompareHash();

  if (elements.compareDialog.open) {
    if (compareIds.length < 2) elements.compareDialog.close();
    else renderCompareDialog();
  }
}

function toggleCompare(id) {
  if (compareIds.includes(id)) {
    setCompareIds(compareIds.filter(selectedId => selectedId !== id));
  } else if (compareIds.length >= COMPARE_MAX) {
    flashCompareLimit();
  } else {
    setCompareIds([...compareIds, id]);
  }
}

/**
 * Update the toggles of the rendered cards in place, without rebuilding the grid
 */
function updateCardToggles() {
  const full = compareIds.length >= COMPARE_MAX;
  elements.grid.querySelectorAll('.card').forEach(card => {
    const selected = compareIds.includes(card.dataset.managerId);
    const toggle = card.querySelector('[data-compare-toggle]');
    card.classList.toggle('card--selected', selected);
    toggle.setAttribute('aria-pressed', String(selected));
    toggle.setAttribute('aria-disabled', String(full && !selected));
    toggle.title = compareToggleTitle(selected, full && !selected);
  });
}

function createCompareChip(manager) {
  return `
    <div class="compare-chip">
      <img src="${manager.photo}" alt="" class="compare-chip__photo">
      <span class="compare-chip__text">
        <span class="compare-chip__name">${manager.name}</span>
        <span class="compare-chip__date">${formatShortDate(manager.releaseDate)}</span>
      </span>
      <button
        type="button"
        class="compare-chip__remove"
        data-compare-remove="${manager.id}"
        aria-label="Remove ${manager.name} (${formatShortDate(manager.releaseDate)}) from comparison"
        title="Remove from comparison"
      >&times;</button>
    </div>
  `;
}

function renderCompareBar() {
  const count = compareIds.length;
  elements.compareBar.hidden = count === 0;
  document.body.classList.toggle('has-compare-bar', count > 0);

  const slots = compareIds.map(id => createCompareChip(managersById.get(id)));
  for (let i = count; i < COMPARE_MAX; i++) {
    slots.push('<div class="compare-chip compare-chip--empty" aria-hidden="true"></div>');
  }
  elements.compareSlots.innerHTML = slots.join('');

  elements.compareOpen.disabled = count < 2;
  elements.compareOpen.textContent = count >= 2 ? `Compare (${count})` : 'Compare';
  renderCompareHint();
}

function renderCompareHint() {
  const count = compareIds.length;
  elements.compareHint.textContent = count < 2
    ? 'Select 1 more manager'
    : `${count} of ${COMPARE_MAX} selected`;
  elements.compareBar.classList.remove('compare-bar--alert');
}

let compareHintTimer;

/**
 * Explain why a card can't be added once the selection is full
 */
function flashCompareLimit() {
  clearTimeout(compareHintTimer);
  elements.compareHint.textContent = `Max ${COMPARE_MAX} managers, remove one first`;
  elements.compareBar.classList.remove('compare-bar--alert');
  // Restart the shake animation if the limit is hit again while it runs
  void elements.compareBar.offsetWidth;
  elements.compareBar.classList.add('compare-bar--alert');
  compareHintTimer = setTimeout(renderCompareHint, 2500);
}

/**
 * Highest rating in a playstyle row, or null when there's no single winner:
 * all managers rated the same, or nobody rated (Overload is N/A on older managers).
 */
function bestPlaystyleValue(selection, key) {
  const values = selection.map(manager => manager.teamPlaystyleProficiency[key]);
  const rated = values.filter(value => value !== null && value !== undefined);
  if (rated.length === 0) return null;
  const max = Math.max(...rated);
  if (rated.length === values.length && rated.every(value => value === max)) return null;
  return max;
}

function createCompareStat(value, best) {
  if (value === null || value === undefined) {
    return `
      <div class="compare__stat playstyle--na">
        <div class="compare__stat-header"><span class="compare__stat-value playstyle__value">N/A</span></div>
        <div class="playstyle__bar"></div>
      </div>
    `;
  }

  const isBest = value === best;
  return `
    <div class="compare__stat${isBest ? ' compare__stat--best' : ''}">
      <div class="compare__stat-header">
        <span class="compare__stat-value">${value}</span>
        ${isBest ? '<span class="compare__best">Best</span>' : ''}
      </div>
      <div class="playstyle__bar">
        <div class="playstyle__fill ${playstyleFillClass(value)}" style="width: ${value}%"></div>
      </div>
    </div>
  `;
}

function renderCompareDialog() {
  const selection = compareIds.map(id => managersById.get(id));
  const row = render => `
    <div class="compare__cells">
      ${selection.map(manager => `<div class="compare__cell">${render(manager)}</div>`).join('')}
    </div>
  `;

  const managersHtml = row(manager => `
    <div class="compare__manager">
      <button
        type="button"
        class="compare__remove"
        data-compare-remove="${manager.id}"
        aria-label="Remove ${manager.name} (${formatShortDate(manager.releaseDate)}) from comparison"
        title="Remove from comparison"
      >&times;</button>
      <img src="${manager.photo}" alt="${manager.name}" class="compare__photo">
      <div class="compare__name">${manager.name}</div>
      <div class="compare__date">${formatReleaseDate(manager.releaseDate)}</div>
    </div>
  `);

  const boostersHtml = row(manager => `
    <div class="card__boosters">
      ${manager.boosterEffects.map(e => `<span class="card__booster">${e.stat} ${e.value}</span>`).join('')}
    </div>
  `);

  const playstylesHtml = PLAYSTYLE_KEYS.map(key => {
    const best = bestPlaystyleValue(selection, key);
    return `
      <div class="compare__metric">
        <div class="compare__metric-label">${PLAYSTYLE_LABELS[key]}</div>
        ${row(manager => createCompareStat(manager.teamPlaystyleProficiency[key], best))}
      </div>
    `;
  }).join('');

  const linkupsHtml = row(manager => (
    manager.linkUpPlays.length > 0
      ? `<div class="linkups">${manager.linkUpPlays.map(createLinkupHtml).join('')}</div>`
      : '<div class="linkup--none">No Link-Up Play</div>'
  ));

  elements.compareDialogBody.innerHTML = `
    <div class="compare" style="--compare-cols: ${selection.length}">
      <div class="compare__managers">${managersHtml}</div>

      <section class="compare__section">
        <h3 class="card__section-title">Booster Effects</h3>
        ${boostersHtml}
      </section>

      <section class="compare__section">
        <h3 class="card__section-title">Team Playstyle Proficiency</h3>
        ${playstylesHtml}
      </section>

      <section class="compare__section">
        <h3 class="card__section-title">Link-Up Plays</h3>
        ${linkupsHtml}
      </section>
    </div>
  `;
}

function openCompareDialog() {
  if (compareIds.length < 2) return;
  renderCompareDialog();
  if (!elements.compareDialog.open) elements.compareDialog.showModal();
  elements.compareDialogBody.scrollTop = 0;
}

// Event Listeners
elements.search.addEventListener('input', applyFilters);

// Select existing text when the field is clicked/focused, but let a second
// click inside the field place the caret normally.
let searchSelectOnMouseUp = false;
elements.search.addEventListener('focus', () => {
  searchSelectOnMouseUp = true;
  elements.search.select();
});
elements.search.addEventListener('mouseup', (e) => {
  if (searchSelectOnMouseUp) {
    e.preventDefault();
    searchSelectOnMouseUp = false;
  }
});
elements.search.addEventListener('blur', () => {
  searchSelectOnMouseUp = false;
});

elements.sortBy.addEventListener('change', applyFilters);
elements.playstyleCheckboxes.forEach(cb => cb.addEventListener('change', applyFilters));
elements.boosterFilter.addEventListener('change', applyFilters);
elements.linkupFilter.addEventListener('change', applyFilters);
// Reset button. iOS Safari only opens the keyboard for a focus() made
// synchronously inside a *touch* handler -- the synthetic click that follows a
// tap no longer carries that permission, which is why focusing from 'click'
// does nothing on a phone. So handle taps on touchend (cancelling it suppresses
// the synthetic click) and keep 'click' for mouse and keyboard activation.
let lastResetTouch = 0;

elements.resetBtn.addEventListener('touchend', (e) => {
  e.preventDefault();
  lastResetTouch = Date.now();
  resetFilters();
}, { passive: false });

elements.resetBtn.addEventListener('click', () => {
  // Skip the synthetic click if a browser fires it despite the preventDefault.
  if (Date.now() - lastResetTouch < 500) return;
  resetFilters();
});

// Compare. The grid and the bar are rebuilt with innerHTML, so their buttons
// are handled by delegation.
elements.grid.addEventListener('click', (e) => {
  const toggle = e.target.closest('[data-compare-toggle]');
  if (toggle) toggleCompare(toggle.closest('.card').dataset.managerId);
});

function handleCompareRemove(e) {
  const remove = e.target.closest('[data-compare-remove]');
  if (remove) toggleCompare(remove.dataset.compareRemove);
}
elements.compareSlots.addEventListener('click', handleCompareRemove);
elements.compareDialogBody.addEventListener('click', handleCompareRemove);

elements.compareClear.addEventListener('click', () => setCompareIds([]));
elements.compareOpen.addEventListener('click', openCompareDialog);
elements.compareDialogClose.addEventListener('click', () => elements.compareDialog.close());

// A click on the backdrop lands on the <dialog> itself; the panel covers the rest.
elements.compareDialog.addEventListener('click', (e) => {
  if (e.target === elements.compareDialog) elements.compareDialog.close();
});

// Expose the bar's height to CSS, so the Playstyle Guide button and the footer
// can move out of its way.
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--compare-bar-height', `${elements.compareBar.offsetHeight}px`);
}).observe(elements.compareBar);

// Playstyle Guide Popup
const playstyleGuideBtn = document.getElementById('playstyle-guide-btn');
const playstyleGuidePopup = document.getElementById('playstyle-guide-popup');
const playstyleGuideClose = document.getElementById('playstyle-guide-close');

playstyleGuideBtn.addEventListener('click', () => {
  playstyleGuidePopup.hidden = !playstyleGuidePopup.hidden;
});

playstyleGuideClose.addEventListener('click', () => {
  playstyleGuidePopup.hidden = true;
});

// Close popup when clicking outside
document.addEventListener('click', (e) => {
  if (!playstyleGuidePopup.hidden &&
      !playstyleGuidePopup.contains(e.target) &&
      !playstyleGuideBtn.contains(e.target)) {
    playstyleGuidePopup.hidden = true;
  }
});

// Initialize
loadManagers();

// Ad Slot
// The Adsterra script is blocked outright by ad blockers and can also return no fill.
// Either way the container stays empty, so collapse the reserved space instead of
// leaving a bordered gap above the manager grid.
const adSlot = document.querySelector('.ad-slot');
const adContainer = document.getElementById('container-a061f2c80960174464989f9e71a4eab7');

if (adSlot && adContainer) {
  // Hide once the network has had a fair chance to inject.
  setTimeout(() => {
    if (adContainer.childElementCount === 0) adSlot.hidden = true;
  }, 2500);

  // ...but bring it back if the ad turns up late on a slow connection.
  new MutationObserver((mutations, observer) => {
    if (adContainer.childElementCount > 0) {
      adSlot.hidden = false;
      observer.disconnect();
    }
  }).observe(adContainer, { childList: true });
}
