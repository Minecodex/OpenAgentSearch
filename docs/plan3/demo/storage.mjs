import { catalogNeedsUpgrade, projects, seedProject, upgradeCatalog } from './model.mjs';

const databaseName = 'openagentsearch-plan3-catalog-v2';
const bucket = 'catalog';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(bucket);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Read, change and publish one record in a single transaction, including across tabs.
function record(db, id, mutate) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(bucket, mutate ? 'readwrite' : 'readonly');
    const objectStore = tx.objectStore(bucket);
    const request = objectStore.get(id);
    let result;
    let failure;
    request.onsuccess = () => {
      try {
        result = request.result;
        if (mutate) {
          result = mutate(result);
          objectStore.put(result, id);
        }
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || Error('storage'));
  });
}

const encode = new TextEncoder();
const decode = new TextDecoder();
function cipher(key) {
  return {
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encode.encode(value));
      return { iv, bytes };
    },
    async reveal(secret) {
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: secret.iv }, key, secret.bytes);
      return decode.decode(bytes);
    },
  };
}

function initialCatalog(exampleSecret) {
  return { revision: 0, trialSchema:2, projects: Object.fromEntries(Object.keys(projects).map(id => [id, seedProject(exampleSecret)])) };
}

function amended(state, project, edit) {
  edit(state.projects[project]);
  state.revision++;
  return state;
}

async function persistentRepository(db) {
  let key = await record(db, 'key');
  if (!key) {
    const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    key = await record(db, 'key', existing => existing || candidate);
  }
  const secrets = cipher(key);
  const existingState = await record(db, 'state');
  if (!existingState) {
    const example = await secrets.seal('sample-account-password');
    await record(db, 'state', existing => existing || initialCatalog(example));
  } else if (catalogNeedsUpgrade(existingState)) await record(db,'state',upgradeCatalog);
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel(databaseName) : null;
  return {
    ...secrets, persistent: true, read: () => record(db, 'state'),
    async update(project, edit) {
      const state = await record(db, 'state', current => amended(current, project, edit));
      updates?.postMessage(state.revision);
      return state;
    },
    subscribe(fn) {
      updates?.addEventListener('message', fn);
      return () => updates?.removeEventListener('message', fn);
    },
  };
}

export async function openRepository() {
  let db;
  try {
    db = await openDatabase();
    return await persistentRepository(db);
  } catch {
    db?.close();
    const memory = new Map();
    const seal = value => {
      const key = memory.size + 1;
      memory.set(key, value);
      return key;
    };
    let state = initialCatalog(seal('sample-account-password'));
    return {
      persistent: false, seal, reveal: key => memory.get(key),
      read: () => state, subscribe: () => () => {},
      update(project, edit) {
        state = amended(structuredClone(state), project, edit);
        return state;
      },
    };
  }
}
