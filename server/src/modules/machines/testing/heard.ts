import type { Db, MachineId } from '../../../platform/index.ts'

export async function heardAt(db: Db, machineId: MachineId, at: Date): Promise<void> {
  await db.query('update machines_computers set last_seen_at = $2 where id = $1', [machineId, at])
}
