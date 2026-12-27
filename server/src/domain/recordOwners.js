// Whose record it is: one of the accounts that can sign in. A new record belongs to whoever made it, or to the
// first owner's account when nobody was signed in (first_owner_user() in migration 093).
import { mayChangeOwner } from '../../../src/lib/recordOwners.js';
import { requireOwner, forbidden } from './access.js';
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';

/** Everyone a record can belong to, by name. Emails and roles stay with the owner. */
export const listOwners = async (db) => (await db.query('SELECT id, name, disabled FROM users ORDER BY created_at, id')).rows;

async function checkAccount(db, id) {
  const user = (await db.query('SELECT disabled FROM users WHERE id = $1', [String(id)])).rows[0];
  if (!user || user.disabled) throw badRequest('Choose an account that can sign in.');
}

/** The owner a new record starts with. Undefined leaves it to the database. */
export async function ownerForNew(db, access, wanted) {
  if (!wanted) return access.userId || undefined;
  if (wanted !== access.userId && !mayChangeOwner(access)) throw forbidden('Your account can’t give records to someone else. Ask the owner to switch it on.');
  await checkAccount(db, wanted);
  return wanted;
}

/** Checks a change of owner. A form that sends back what it was shown, or nobody, changes nothing. */
export async function checkOwnerChange(db, access, before, patch) {
  if (patch.owner_user_id === undefined) return patch;
  if (!patch.owner_user_id || patch.owner_user_id === before.owner_user_id) {
    const { owner_user_id, ...rest } = patch; // eslint-disable-line no-unused-vars
    return rest;
  }
  if (!mayChangeOwner(access)) throw forbidden('Your account can’t change who owns a record. Ask the owner to switch it on.');
  await checkAccount(db, patch.owner_user_id);
  return patch;
}

const ELSEWHERE = { recipes: ['recipes', 'recipe'], tables: ['data_tables', 'data_table'] };

/** Recipes and tables have their own save, so their owner is changed by itself. */
export async function setOwner(db, kind, id, userId, access) {
  requireOwner(access);
  if (!userId) throw badRequest('Choose who owns this.');
  const [table, recordType] = Object.hasOwn(ELSEWHERE, kind) ? ELSEWHERE[kind] : [];
  if (!table) throw notFound('That can’t have an owner.');
  const before = (await db.query(`SELECT id, owner_user_id FROM ${table} WHERE id = $1`, [id])).rows[0];
  if (!before) throw notFound('Record not found');
  const patch = await checkOwnerChange(db, access, before, { owner_user_id: userId });
  if (patch.owner_user_id === undefined) return before;
  const after = (await db.query(`UPDATE ${table} SET owner_user_id = $2 WHERE id = $1 RETURNING id, owner_user_id`, [id, userId])).rows[0];
  await audit(db, { actor: access.actor, action: 'update', recordType, recordId: id, before, after });
  return after;
}

/** Makes a recipe or a table and gives it to whoever was chosen. The choice is checked before anything is made. */
export async function createOwned(db, kind, access, wanted, create) {
  if (wanted) await ownerForNew(db, access, wanted);
  const made = await create();
  if (!wanted || wanted === made.owner_user_id) return made;
  return { ...made, ...(await setOwner(db, kind, made.id, wanted, access)) };
}
