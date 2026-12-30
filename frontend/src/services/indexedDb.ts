import JSZip from 'jszip';
import type { ProjectDocument, ProjectSummary } from '../types/document';

const DB_NAME = 'pagestudio_local_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_RECOVERY = 'recovery';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_RECOVERY)) {
        db.createObjectStore(STORE_RECOVERY, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToIndexedDb(project: ProjectDocument): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_RECOVERY], 'readwrite');
      tx.objectStore(STORE_PROJECTS).put(project);
      tx.objectStore(STORE_RECOVERY).put({
        id: 'latest',
        projectId: project.id,
        savedAt: new Date().toISOString(),
        project,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful no-op in environments without IndexedDB (e.g. unit test jsdom)
  }
}

export async function getProjectFromIndexedDb(projectId: string): Promise<ProjectDocument | null> {
  try {
    const db = await openDb();
    const result = await new Promise<ProjectDocument | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).get(projectId);
      req.onsuccess = () => resolve((req.result as ProjectDocument) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function listIndexedDbProjects(): Promise<ProjectSummary[]> {
  try {
    const db = await openDb();
    const docs = await new Promise<ProjectDocument[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => resolve((req.result as ProjectDocument[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return docs
      .map((p) => {
        const thumbId = p.thumbnailAssetId || p.pages[0]?.sourcePreviewAssetId;
        return {
          id: p.id,
          name: p.name,
          description: p.description,
          pageCount: p.pages.length,
          updatedAt: p.updatedAt,
          createdAt: p.createdAt,
          sourceFilename: p.sourceFile?.filename || null,
          thumbnailUrl: thumbId ? p.assets[thumbId]?.url || null : null,
          defaultLanguage: p.defaultLanguage,
          source: 'indexeddb' as const,
        };
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } catch {
    return [];
  }
}

export async function deleteProjectFromIndexedDb(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}

export async function getRecoverySnapshot(): Promise<{
  projectId: string;
  savedAt: string;
  project: ProjectDocument;
} | null> {
  try {
    const db = await openDb();
    const result = await new Promise<{
      projectId: string;
      savedAt: string;
      project: ProjectDocument;
    } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_RECOVERY, 'readonly');
      const req = tx.objectStore(STORE_RECOVERY).get('latest');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

/** Client-side fallback to bundle a .pagesstudio ZIP archive directly in the browser if backend is offline. */
export async function buildClientPagesStudioArchive(project: ProjectDocument): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        format: 'pagesstudio-archive',
        version: '1.0.0',
        projectId: project.id,
        name: project.name,
        exportedAt: new Date().toISOString(),
        pageCount: project.pages.length,
      },
      null,
      2
    )
  );
  zip.file('project.json', JSON.stringify(project, null, 2));
  return zip.generateAsync({ type: 'blob' });
}
