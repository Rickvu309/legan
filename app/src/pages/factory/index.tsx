import type { ComponentType } from 'react'

type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

type Route = { path: string; area: 'home'; layout: 'home'; Component: ComponentType<RouteProps> }

export const routes: Route[] = []
