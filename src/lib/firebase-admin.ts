import { cert, getApp, getApps, initializeApp, ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

type RawServiceAccount = ServiceAccount & {
  project_id?: string;
  private_key?: string;
  client_email?: string;
};

let credentialMode: 'service_account' | 'project_id_only' = 'project_id_only';
let credentialParseWarning: string | undefined;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseFirebaseServiceAccount(rawInput: string | undefined): RawServiceAccount | null {
  const cleaned = stripWrappingQuotes(rawInput || '');
  if (!cleaned) return null;

  let jsonCandidate = cleaned;
  if (!jsonCandidate.startsWith('{')) {
    try {
      const decoded = Buffer.from(cleaned, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        jsonCandidate = decoded;
      }
    } catch {
      // Not base64; let JSON.parse report cleanly below.
    }
  }

  let parsed: RawServiceAccount;
  try {
    parsed = JSON.parse(jsonCandidate) as RawServiceAccount;
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must decode to an object.');
  }

  const rawPrivateKey = parsed.privateKey ?? parsed.private_key;
  if (typeof rawPrivateKey === 'string') {
    const normalizedKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
    parsed.privateKey = normalizedKey;
    parsed.private_key = normalizedKey;
  }

  const clientEmail = parsed.clientEmail ?? parsed.client_email;
  const projectId = parsed.projectId ?? parsed.project_id;

  if (!clientEmail || !parsed.privateKey) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_JSON is missing required client_email or private_key fields.'
    );
  }

  return {
    ...parsed,
    projectId: typeof projectId === 'string' ? projectId.trim() : undefined,
    clientEmail: typeof clientEmail === 'string' ? clientEmail.trim() : undefined,
    privateKey: parsed.privateKey,
  };
}

let serviceAccount: RawServiceAccount | null = null;
try {
  serviceAccount = parseFirebaseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
} catch (err) {
  credentialParseWarning = err instanceof Error ? err.message : 'Invalid service account JSON.';
  console.warn('Firebase Admin credential warning:', credentialParseWarning);
}

const resolvedProjectId =
  stripWrappingQuotes(process.env.FIREBASE_PROJECT_ID || '') ||
  serviceAccount?.projectId ||
  serviceAccount?.project_id ||
  firebaseConfig.projectId;

const app = getApps().length
  ? getApp()
  : (() => {
      if (serviceAccount) {
        credentialMode = 'service_account';
        return initializeApp({
          credential: cert(serviceAccount),
          projectId: resolvedProjectId,
        });
      }
      return initializeApp({
        projectId: resolvedProjectId,
      });
    })();

if (getApps().length && serviceAccount && credentialMode !== 'service_account') {
  credentialMode = 'service_account';
}

export const adminAuth = getAuth(app);

export function getFirebaseAdminStatus() {
  return {
    initialized: getApps().length > 0,
    projectId: resolvedProjectId,
    credentialMode,
    ...(credentialParseWarning ? { warning: credentialParseWarning } : {}),
  };
}
