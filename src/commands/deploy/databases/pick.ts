import { FaableDatabase } from '../../../api/FaableApi'

// Which resource a command means (arch/database, D-13/D-14). An app fills
// two slots: one SQL database (MariaDB or PostgreSQL, FAABLE_DATABASE_*)
// and one Redis (FAABLE_REDIS_*). `--engine redis` picks the Redis slot;
// anything else, or nothing, the SQL one.

export type Slot = 'database' | 'redis'
export const slot_of = (engine?: string | null): Slot =>
  engine === 'redis' ? 'redis' : 'database'

const bare = (id: string) => id.replace(/^app_/, '')

/** The apps that use it, owner first; an api from before links: the owner. */
export const users_of = (db: FaableDatabase) =>
  db.app_ids?.length ? db.app_ids : [db.app_id]

/** The one of `dbs` in that slot still in use (not retained), or null. */
export const pick_in_slot = (
  dbs: FaableDatabase[],
  slot: Slot
): FaableDatabase | null =>
  dbs.find(d => d.state !== 'retained' && slot_of(d.engine) === slot) ?? null

/** Whether `app_id` owns it (the others are linked). */
export const owns = (db: FaableDatabase, app_id: string) =>
  bare(db.app_id) === bare(app_id)

/** Whether `app_id` uses it at all. */
export const uses = (db: FaableDatabase, app_id: string) =>
  users_of(db).some(id => bare(id) === bare(app_id))
