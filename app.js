const initialItems = {
  vinyls: [],
  cds: [],
  movies: [],
  showsAnime: [],
  books: []
};

const labels = { vinyls: 'Side A / Side B', cds: 'Disc A / Disc B', movies: 'Fade In / Eyes Up', showsAnime: 'Opening / Closing', books: 'Bound / Read' };
const titles = { vinyls: 'The Vinyl Vault', cds: 'The CD Reserve', movies: 'The Film Treasury', showsAnime: 'The Binge Bank', books: 'The Book Keep' };
const storageKey = 'mi-coleccion';
const favoritesStorageKey = 'mi-coleccion-top-4';
const supabaseClient = window.supabaseConfig?.url && window.supabaseConfig?.anonKey
  ? window.supabase.createClient(window.supabaseConfig.url, window.supabaseConfig.anonKey)
  : null;
let collection;
let favorites = { albums: [], movies: [], showsAnime: [], books: [] };

try {
  const storedFavorites = JSON.parse(localStorage.getItem(favoritesStorageKey)) || {};
  Object.keys(favorites).forEach((type) => {
    favorites[type] = Array.isArray(storedFavorites[type]) ? storedFavorites[type].slice(0, 4).map((entry) => typeof entry === 'string'
      ? { type: entry.split('|')[0], key: entry.split('|').slice(1).join('|') }
      : entry) : [];
  });
} catch (error) {
  favorites = { albums: [], movies: [], showsAnime: [], books: [] };
}

try {
  const sourceCollection = window.collectionData || initialItems;
  const storedCollection = JSON.parse(localStorage.getItem(storageKey)) || {};
  collection = structuredClone(sourceCollection);
  Object.keys(initialItems).forEach((type) => {
    const storedItems = Array.isArray(storedCollection[type]) ? storedCollection[type] : [];
    const sourceItems = Array.isArray(collection[type]) ? collection[type] : [];
    const storedKeys = new Set(storedItems.map((item) => `${item.title}\u0000${item.creator}`));
    collection[type] = [
      ...sourceItems.filter((item) => !storedKeys.has(`${item.title}\u0000${item.creator}`)),
      ...storedItems
    ];
  });
} catch (error) {
  collection = structuredClone(initialItems);
}
Object.keys(initialItems).forEach((type) => {
  if (!Array.isArray(collection[type])) collection[type] = [];
});

async function saveCollection(item, type) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(collection));
    if (supabaseClient) {
      const payload = {
        type,
        title: item.title,
        creator: item.creator,
        year: item.year,
        image: item.image,
        link: item.link || '',
        color: item.color || '',
        edition: item.edition || '',
        format: item.format || '',
        is_top4: false,
        top4_order: null
      };
      const query = item.id
        ? supabaseClient.from('collection_items').update(payload).eq('id', item.id).select().single()
        : supabaseClient.from('collection_items').insert(payload).select().single();
      const { data, error } = await query;
      if (error) throw error;
      item.id = data.id;
    }
    return true;
  } catch (error) {
    console.error('Could not save the collection.', error);
    const detail = error?.message || error?.details || 'Unknown error';
    window.alert(`Could not save the collection: ${detail}`);
    return false;
  }
}

async function loadRemoteCollection() {
  if (!supabaseClient) return;
  const { data, error } = await supabaseClient
    .from('collection_items')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  if (!data.length) {
    const seedItems = Object.entries(collection).flatMap(([type, entries]) => entries.map((item) => ({ ...item, type })));
    if (seedItems.length) {
      const { error: seedError } = await supabaseClient.from('collection_items').insert(seedItems);
      if (seedError) throw seedError;
      return loadRemoteCollection();
    }
  }
  collection = structuredClone(initialItems);
  data.forEach(({ id, type, ...item }) => {
    if (collection[type]) collection[type].push({ id, ...item });
  });
  favorites = { albums: [], movies: [], showsAnime: [], books: [] };
  const { data: top4Data, error: top4Error } = await supabaseClient
    .from('top4_items')
    .select('*')
    .order('top4_order', { ascending: true });
  if (top4Error) {
    console.warn('Top 4 table is not available yet. Run supabase-schema.sql in Supabase.', top4Error);
    return;
  }
  top4Data.forEach(({ id, type, top4_order, ...item }) => {
    const favoriteType = type === 'vinyls' || type === 'cds' ? 'albums' : type;
    favorites[favoriteType].push({ id, type, order: top4_order, item });
  });
}
const pageTypes = ['home', ...Object.keys(initialItems)];
const requestedType = new URLSearchParams(window.location.search).get('type');
let activeType = pageTypes.includes(requestedType) ? requestedType : 'home';
let editingIndex = null;
let editingType = null;
let dialogMode = 'collection';
let sourceFileHandle = null;

const grid = document.querySelector('#collectionGrid');
const emptyState = document.querySelector('#emptyState');
const searchInput = document.querySelector('#searchInput');
const form = document.querySelector('#addForm');
const pageUpButton = document.querySelector('#pageUpButton');
const introBand = document.querySelector('#introBand');
const heartDivider = document.querySelector('#heartDivider');

function updateIntroVisibility() {
  const isHomePage = activeType === 'home';
  introBand.hidden = !isHomePage;
  heartDivider.hidden = !isHomePage;
}

updateIntroVisibility();

function updatePageUpButton() {
  const isVisible = window.scrollY > 240;
  pageUpButton.classList.toggle('is-visible', isVisible);
  pageUpButton.tabIndex = isVisible ? 0 : -1;
  pageUpButton.setAttribute('aria-hidden', String(!isVisible));
}

window.addEventListener('scroll', updatePageUpButton, { passive: true });
pageUpButton.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
updatePageUpButton();

function requireEditorAccess() {
  const password = window.prompt('Enter the editor password:');
  if (password !== window.supabaseConfig?.editorPassword) {
    window.alert('That password is not correct.');
    return false;
  }
  return true;
}

function configureForm(type) {
  const fieldRules = {
    vinyls: { title: 'Vinyl title', titlePlaceholder: 'e.g. Love Deluxe', creator: 'Artist', placeholder: 'e.g. Sade', year: 'Year', visible: ['colorField', 'entryLinkField'], required: [] },
    cds: { title: 'CD title', titlePlaceholder: 'e.g. Koi No Yokan', creator: 'Artist', placeholder: 'e.g. Deftones', year: 'Year', visible: ['entryLinkField'], required: [] },
    movies: { title: 'Movie title', titlePlaceholder: 'e.g. The Matrix', creator: 'Director', placeholder: 'e.g. The Wachowskis', year: 'Release year', visible: ['editionField', 'formatField', 'entryLinkField'], required: ['editionField', 'formatField'] },
    showsAnime: { title: 'Title', titlePlaceholder: 'NANA', creator: 'Director', placeholder: 'Ai Yazawa', year: 'Release year', visible: ['editionField', 'formatField', 'entryLinkField'], required: ['editionField', 'formatField'] },
    books: { title: 'Book title', titlePlaceholder: 'e.g. The Unworthy', creator: 'Author', placeholder: 'e.g. Augustina Bazterrica', year: 'Year', visible: ['bookEditionField'], required: ['bookEditionField'] }
  }[type];
  const titleField = document.querySelector('#titleField');
  titleField.firstChild.textContent = fieldRules.title;
  titleField.querySelector('input').placeholder = fieldRules.titlePlaceholder;
  const creatorField = document.querySelector('#creatorField');
  const yearField = document.querySelector('#yearField');
  creatorField.firstChild.textContent = fieldRules.creator;
  creatorField.querySelector('input').placeholder = fieldRules.placeholder;
  yearField.firstChild.textContent = fieldRules.year;

  ['colorField', 'bookEditionField', 'entryLinkField'].forEach((fieldId) => {
    const field = document.querySelector(`#${fieldId}`);
    const control = field.querySelector('input, select');
    const visible = fieldRules.visible.includes(fieldId);
    field.hidden = !visible;
    control.disabled = !visible;
    control.required = fieldRules.required.includes(fieldId);
    if (!visible) control.value = '';
  });
  const isShowsAnime = type === 'showsAnime';
  const hasPhysicalEdition = type === 'movies' || isShowsAnime;
  document.querySelector('#editionField').hidden = !hasPhysicalEdition;
  document.querySelector('#formatField').hidden = !hasPhysicalEdition;
  const editionSelect = document.querySelector('#editionSelect');
  const editionInput = document.querySelector('#editionInput');
  const formatSelect = document.querySelector('#formatSelect');
  const formatInput = document.querySelector('#formatInput');
  editionSelect.hidden = isShowsAnime;
  editionSelect.disabled = !hasPhysicalEdition || isShowsAnime;
  editionSelect.required = !isShowsAnime && type === 'movies';
  editionInput.hidden = !isShowsAnime;
  editionInput.disabled = !isShowsAnime;
  editionInput.required = isShowsAnime;
  formatSelect.hidden = isShowsAnime;
  formatSelect.disabled = !hasPhysicalEdition || isShowsAnime;
  formatSelect.required = !isShowsAnime && type === 'movies';
  formatInput.hidden = !isShowsAnime;
  formatInput.disabled = !isShowsAnime;
  formatInput.required = isShowsAnime;
  if (!isShowsAnime) {
    editionInput.value = '';
    formatInput.value = '';
    if (type !== 'movies') {
      editionSelect.value = '';
      formatSelect.value = '';
    }
  } else {
    editionInput.placeholder = 'Steelbook';
    formatInput.placeholder = 'Blu ray';
  }
  document.querySelector('#entryLinkField input').placeholder = isShowsAnime ? 'https://www.imdb.com/title/...' : 'https://spotify.com/...';
}

function getExternalLink(value) {
  try {
    const url = new URL(value, window.location.href);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch (error) {
    return '';
  }
}

function render() {
  updateIntroVisibility();
  const query = searchInput.value.trim().toLowerCase();
  document.querySelectorAll('.tab').forEach((tab) => {
    const count = tab.querySelector('span');
    if (count) count.textContent = String(collection[tab.dataset.type].length).padStart(2, '0');
    const selected = tab.dataset.type === activeType;
    tab.classList.toggle('is-active', selected);
    if (selected) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
    if (activeType === 'home') {
    grid.classList.add('home-grid');
      renderHome(query);
      return;
    }
  grid.classList.remove('home-grid');
  const items = collection[activeType]
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => `${item.title} ${item.creator} ${item.year} ${item.edition || ''} ${item.format || ''} ${item.color || ''}`.toLowerCase().includes(query));
  const totalItems = Object.values(collection).reduce((total, items) => total + items.length, 0);
  document.querySelector('#archiveCount').textContent = String(totalItems).padStart(2, '0');
  document.querySelector('#sectionEyebrow').textContent = labels[activeType];
  document.querySelector('#sectionTitle').textContent = titles[activeType];
  document.querySelector('#visibleCount').textContent = String(items.length).padStart(2, '0');
  grid.innerHTML = items.map(({ item, index }) => `
    <article class="media-card ${activeType === 'movies' || activeType === 'showsAnime' ? 'movie-card' : activeType === 'books' ? 'book-card' : ''}" style="animation-delay: ${index * 55}ms">
      ${activeType !== 'books' && getExternalLink(item.link) ? `<a class="cover-link" href="${getExternalLink(item.link)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${item.title} link"><div class="cover-wrap"><img src="${item.image}" alt="${item.title} cover art" loading="lazy"></div></a>` : `<div class="cover-wrap"><img src="${item.image}" alt="${item.title} cover art" loading="lazy"></div>`}
      <div class="card-info">
        <div><h3 class="card-title">${item.title}</h3><p class="card-creator">${item.creator}</p>${activeType === 'vinyls' && item.color ? `<p class="card-detail">${item.color}</p>` : ''}${(activeType === 'movies' || activeType === 'showsAnime' || activeType === 'books') && item.edition ? `<p class="card-detail">${item.edition}</p>` : ''}</div>
        <span class="card-year">${item.year}</span>
      </div>
      <div class="card-footer"><span class="type-label">${activeType === 'showsAnime' ? 'shows & anime' : activeType.slice(0, -1)}</span><div class="card-actions"><button class="favorite-button ${isFavorite(activeType, item) ? 'is-favorite' : ''}" type="button" data-type="${activeType}" data-index="${index}" aria-label="${isFavorite(activeType, item) ? 'Remove' : 'Add'} ${item.title} ${isFavorite(activeType, item) ? 'from' : 'to'} Top 4" title="${isFavorite(activeType, item) ? 'Remove from Top 4' : 'Add to Top 4'}">${isFavorite(activeType, item) ? '★' : '☆'}</button><button class="edit-button" type="button" data-index="${index}" aria-label="Edit ${item.title}" title="Edit item">✎</button><button class="delete-button" type="button" data-index="${index}" aria-label="Delete ${item.title}" title="Delete item">×</button></div></div>
    </article>`).join('');
  emptyState.hidden = items.length > 0;
}

  function itemKey(item) {
    return `${item.title}\u0000${item.creator}`;
  }

  function isFavorite(type, item) {
    const favoriteType = type === 'vinyls' || type === 'cds' ? 'albums' : type;
    return favorites[favoriteType].some((entry) => entry.type === type && itemKey(entry.item || {}) === itemKey(item));
  }

  function saveFavorites() {
    localStorage.setItem(favoritesStorageKey, JSON.stringify(favorites));
  }

  function renderHome(query) {
    const sections = [
      { type: 'albums', label: 'Favorite albums', title: 'Top 4 albums' },
      { type: 'movies', label: 'Favorite movies', title: 'Top 4 films' },
      { type: 'books', label: 'Favorite books', title: 'Top 4 reads' }
    ];
    const matches = (item) => `${item.title} ${item.creator} ${item.year} ${item.edition || ''} ${item.format || ''} ${item.color || ''}`.toLowerCase().includes(query);
    grid.innerHTML = sections.map(({ type, label, title }) => {
      const items = favorites[type].map((entry) => ({ item: entry.item, sourceType: entry.type, entry }))
        .filter(({ item }) => matches(item))
        .sort((left, right) => left.entry.order - right.entry.order);
      return `<section class="top4-section"><div class="section-heading"><div><p class="eyebrow">${label}</p><h2>${title}</h2></div><button class="add-favorite-button" type="button" data-favorite-type="${type}">+ Add favorite</button></div><div class="collection-grid">${items.map(({ item, sourceType, entry }) => renderCard(item, sourceType, collection[sourceType].indexOf(item), entry.id)).join('')}</div><p class="empty-state" ${items.length ? 'hidden' : ''}>Choose up to four from the ${type} collection.</p></section>`;
    }).join('');
    const totalItems = Object.values(collection).reduce((total, items) => total + items.length, 0);
    const selectedItems = Object.values(favorites).reduce((total, items) => total + items.length, 0);
    document.querySelector('#archiveCount').textContent = String(totalItems).padStart(2, '0');
    document.querySelector('#sectionEyebrow').textContent = 'A small, personal edit';
    document.querySelector('#sectionTitle').textContent = 'My Top 4';
    document.querySelector('#visibleCount').textContent = String(selectedItems).padStart(2, '0');
    emptyState.hidden = true;
  }

  function renderCard(item, type, index, favoriteId = '') {
    return `<article class="media-card ${type === 'movies' || type === 'showsAnime' ? 'movie-card' : type === 'books' ? 'book-card' : ''}">
      ${type !== 'books' && getExternalLink(item.link) ? `<a class="cover-link" href="${getExternalLink(item.link)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${item.title} link"><div class="cover-wrap"><img src="${item.image}" alt="${item.title} cover art" loading="lazy"></div></a>` : `<div class="cover-wrap"><img src="${item.image}" alt="${item.title} cover art" loading="lazy"></div>`}
      <div class="card-info"><div><h3 class="card-title">${item.title}</h3><p class="card-creator">${item.creator}</p>${type === 'vinyls' && item.color ? `<p class="card-detail">${item.color}</p>` : ''}${(type === 'movies' || type === 'showsAnime' || type === 'books') && item.edition ? `<p class="card-detail">${item.edition}</p>` : ''}</div><span class="card-year">${item.year}</span></div>
      <div class="card-footer"><span class="type-label">${type === 'showsAnime' ? 'shows & anime' : type.slice(0, -1)}</span><button class="favorite-button is-favorite" type="button" data-type="${type}" data-index="${index}" data-favorite-id="${favoriteId}" aria-label="Remove ${item.title} from Top 4" title="Remove from Top 4">★</button></div>
    </article>`;
  }

function setType(type) {
  if (!pageTypes.includes(type)) return;
  activeType = type;
  window.history.pushState({ type }, '', `?type=${encodeURIComponent(type)}`);
  document.querySelectorAll('.tab').forEach((tab) => {
    const selected = tab.dataset.type === type;
    tab.classList.toggle('is-active', selected);
    if (selected) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  render();
}
window.addEventListener('popstate', () => {
  const type = new URLSearchParams(window.location.search).get('type');
  activeType = pageTypes.includes(type) ? type : 'home';
  render();
});
searchInput.addEventListener('input', render);
async function toggleFavorite(type, item, favoriteId = '') {
  const favoriteType = type === 'vinyls' || type === 'cds' ? 'albums' : type;
  const index = favoriteId
    ? favorites[favoriteType].findIndex((entry) => String(entry.id) === favoriteId)
    : favorites[favoriteType].findIndex((entry) => entry.type === type && itemKey(entry.item) === itemKey(item));
  if (index >= 0) {
    const [favorite] = favorites[favoriteType].splice(index, 1);
    if (supabaseClient && favorite.id) {
      const { error } = await supabaseClient.from('top4_items').delete().eq('id', favorite.id);
      if (error) throw error;
    }
  } else if (favorites[favoriteType].length < 4) {
    const order = Math.max(-1, ...Object.values(favorites).flat().map((entry) => entry.order)) + 1;
    const favorite = { type, order, item: { ...item } };
    if (supabaseClient) {
      const { id, is_top4, top4_order, ...favoriteData } = favorite.item;
      const { data, error } = await supabaseClient.from('top4_items').insert({ ...favoriteData, type, top4_order: order }).select().single();
      if (error) throw error;
      favorite.id = data.id;
    }
    favorites[favoriteType].push(favorite);
  } else {
    return;
  }
  saveFavorites();
  render();
}
async function saveCollectionToCode() {
  if (!window.showOpenFilePicker) {
    window.alert('This browser cannot write directly to collection-data.js. Use Chrome or Edge.');
    return;
  }
  try {
    if (!sourceFileHandle) {
      [sourceFileHandle] = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'JavaScript data file', accept: { 'text/javascript': ['.js'] } }]
      });
    }
    const writable = await sourceFileHandle.createWritable();
    await writable.write(`window.collectionData = ${JSON.stringify(collection, null, 2)};\n`);
    await writable.close();
  } catch (error) {
    if (error.name !== 'AbortError') window.alert('The entry was saved in the browser but not in the source code.');
  }
}

async function deleteCollectionItem(item, type) {
  try {
    if (supabaseClient && item.id) {
      const { data, error } = await supabaseClient
        .from('collection_items')
        .delete()
        .eq('id', item.id)
        .select('id');
      if (error) throw error;
      if (!data.length) throw new Error('No database row was deleted. Run the delete policy in Supabase SQL Editor.');
    }
    collection[type].splice(collection[type].indexOf(item), 1);
    localStorage.setItem(storageKey, JSON.stringify(collection));
    render();
  } catch (error) {
    console.error('Could not delete the collection item.', error);
    window.alert(`Could not delete the collection item: ${error?.message || 'Unknown error'}`);
  }
}

function openAddDialog() {
  if (!requireEditorAccess()) return;
  dialogMode = 'collection';
  form.dataset.mode = 'collection';
  document.querySelector('#favoriteOnlyField').hidden = false;
  editingIndex = null;
  editingType = null;
  document.querySelector('#addForm').reset();
  document.querySelector('#dialogEyebrow').textContent = 'New arrival';
  document.querySelector('#dialogTitle').textContent = 'Add to the archive';
  document.querySelector('#submitItem').innerHTML = 'Add object <span>↗</span>';
  configureForm(form.elements.medium.value);
  document.querySelector('#addDialog').showModal();
}

function openAddFavorite(type) {
  if (!requireEditorAccess()) return;
  dialogMode = 'favorite';
  form.dataset.mode = 'favorite';
  editingIndex = null;
  editingType = null;
  form.reset();
  const medium = type === 'albums' ? 'vinyls' : type;
  form.elements.medium.value = medium;
  configureForm(medium);
  document.querySelector('#dialogEyebrow').textContent = 'Top 4 selection';
  document.querySelector('#dialogTitle').textContent = 'Add a favorite';
  document.querySelector('#submitItem').innerHTML = 'Add favorite <span>↗</span>';
  document.querySelector('#favoriteOnlyField').hidden = true;
  document.querySelector('#addDialog').showModal();
}

document.querySelector('#addItemTop').addEventListener('click', openAddDialog);
document.querySelector('#dialogClose').addEventListener('click', () => document.querySelector('#addDialog').close());
form.elements.medium.addEventListener('change', (event) => configureForm(event.target.value));
grid.addEventListener('click', (event) => {
  const addFavoriteButton = event.target.closest('.add-favorite-button');
  if (addFavoriteButton) {
    openAddFavorite(addFavoriteButton.dataset.favoriteType);
    return;
  }
  const favoriteButton = event.target.closest('.favorite-button');
  if (favoriteButton) {
    if (!requireEditorAccess()) return;
    const type = favoriteButton.dataset.type;
    const index = Number(favoriteButton.dataset.index);
    const favoriteType = type === 'vinyls' || type === 'cds' ? 'albums' : type;
    const favorite = favorites[favoriteType].find((entry) => String(entry.id) === favoriteButton.dataset.favoriteId);
    const item = favorite?.item || collection[type][index];
    if (item) toggleFavorite(type, item, favoriteButton.dataset.favoriteId).catch((error) => {
      console.error('Could not update the Top 4.', error);
      window.alert(`Could not update the Top 4: ${error?.message || 'Unknown error'}`);
    });
    return;
  }
  const deleteButton = event.target.closest('.delete-button');
  if (deleteButton) {
    if (!requireEditorAccess()) return;
    const item = collection[activeType][Number(deleteButton.dataset.index)];
    if (window.confirm(`Delete "${item.title}" from the collection?`)) deleteCollectionItem(item, activeType);
    return;
  }
  const editButton = event.target.closest('.edit-button');
  if (!editButton) return;
  if (!requireEditorAccess()) return;
  const item = collection[activeType][Number(editButton.dataset.index)];
  editingIndex = Number(editButton.dataset.index);
  editingType = activeType;
  form.elements.title.value = item.title;
  form.elements.creator.value = item.creator;
  form.elements.year.value = item.year === '—' ? '' : item.year;
  form.elements.color.value = item.color || '';
  document.querySelector('#editionSelect').value = item.edition || '';
  document.querySelector('#editionInput').value = item.edition || '';
  form.elements.bookEdition.value = item.edition || '';
  document.querySelector('#formatSelect').value = item.format || '';
  document.querySelector('#formatInput').value = item.format || '';
  form.elements.image.value = item.image;
  form.elements.link.value = item.link || '';
  form.elements.medium.value = activeType;
  configureForm(activeType);
  document.querySelector('#dialogEyebrow').textContent = 'Edit entry';
  document.querySelector('#dialogTitle').textContent = 'Update the archive';
  document.querySelector('#submitItem').innerHTML = 'Save changes <span>↗</span>';
  document.querySelector('#addDialog').showModal();
});
document.addEventListener('keydown', (event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); searchInput.focus(); } });

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const type = form.get('medium');
  const isFavoriteEntry = event.currentTarget.dataset.mode === 'favorite';
  const alsoFavorite = !isFavoriteEntry && form.get('favoriteOnly') === 'on';
  const previousItem = editingIndex === null ? null : collection[editingType][editingIndex];
  const updatedItem = {
    ...(previousItem?.id ? { id: previousItem.id } : {}),
    title: form.get('title'), creator: form.get('creator'), year: form.get('year') || '—',
    image: form.get('image'), link: form.get('link') || '', color: form.get('color') || '',
    edition: type === 'books' ? form.get('bookEdition') || '' : type === 'movies' ? form.get('movieEdition') || '' : form.get('edition') || '', format: type === 'movies' ? form.get('movieFormat') || '' : form.get('format') || ''
  };
  if (isFavoriteEntry) {
    const favoriteType = type === 'vinyls' || type === 'cds' ? 'albums' : type;
    if (favorites[favoriteType].length >= 4) {
      window.alert('This Top 4 is already full.');
      return;
    }
    const order = Math.max(-1, ...Object.values(favorites).flat().map((entry) => entry.order)) + 1;
    const favorite = { type, order, item: updatedItem };
    if (supabaseClient) {
      const { data, error } = await supabaseClient.from('top4_items').insert({ ...updatedItem, type, top4_order: order }).select().single();
      if (error) {
        window.alert(`Could not save the favorite: ${error.message}`);
        return;
      }
      favorite.id = data.id;
    }
    favorites[favoriteType].push(favorite);
    saveFavorites();
    event.currentTarget.reset();
    document.querySelector('#addDialog').close();
    dialogMode = 'collection';
    event.currentTarget.dataset.mode = 'collection';
    document.querySelector('#favoriteOnlyField').hidden = false;
    render();
    return;
  }
  if (editingIndex === null) {
    collection[type].push(updatedItem);
  } else if (editingType === type) {
    collection[type][editingIndex] = updatedItem;
  } else {
    collection[editingType].splice(editingIndex, 1);
    collection[type].push(updatedItem);
  }
  event.currentTarget.reset();
  document.querySelector('#addDialog').close();
  editingIndex = null;
  editingType = null;
  if (!(await saveCollection(updatedItem, type))) return;
  if (alsoFavorite) {
    await toggleFavorite(type, updatedItem);
    return;
  }
  setType(type);
});

loadRemoteCollection()
  .then(render)
  .catch((error) => {
    console.error('Could not load the shared collection.', error);
    window.alert('The shared collection could not be loaded. Showing local data instead.');
    render();
  });
