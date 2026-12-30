export type Answer = {
  text: string
  data: Readonly<Record<string, unknown>>
  page?: { total: number; next: string | null }
}
