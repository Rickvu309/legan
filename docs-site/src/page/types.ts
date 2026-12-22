export interface PageNode {
  type: 'page'
  tab: string
  file: string
  url: string
  title: string
  description: string
}

export interface SeparatorNode {
  type: 'separator'
  label: string
}

export interface FolderNode {
  type: 'folder'
  name: string
  title: string
  depth: number
  children: TreeNode[]
}

export type TreeNode = PageNode | SeparatorNode | FolderNode

export interface Tab {
  id: string
  label: string
  base: string
  children: TreeNode[]
  pages: PageNode[]
}

export interface OutlineItem {
  id: string
  title: string
  depth: number
}

export interface Assets {
  css: string[]
  themeScript: string
  clientScript: string
  font: string
}

export interface ShellProps {
  tabs: Tab[]
  page: PageNode
  outline: OutlineItem[]
  prev: PageNode | null
  next: PageNode | null
  children?: React.ReactNode
}

export interface DocumentProps {
  title: string
  description: string
  canonical: string
  assets: Assets
  children?: React.ReactNode
}
