import type { Db, MachineId } from '../../../platform/index.ts'

export async function heardAt(db: Db, machineId: MachineId, at: Date): Promise<void> {
  await db.query('update machines_computers set last_seen_at = $2 where id = $1', [machineId, at])
}

export async function setComputerAudience(db: Db, machineId: string, audience: 'person' | 'team' | 'workspace', team: string | null): Promise<void> {
  await db.query('update machines_computers set audience = $2, audience_team = $3 where id = $1', [machineId, audience, team])
}
