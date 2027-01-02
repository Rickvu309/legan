import { Button, SettingsSection } from '../../../design-system/index.ts'
import { settingsPath } from '../frame/paths.ts'
import type { BuildAccess } from '../target/mayBuild.ts'
import { ReadyList } from '../target/ReadyList.tsx'
import { NO_PICKER, useReadiness } from './useReadiness.ts'

export function Ready({ project, computer, access }: { project: string; computer: string | null; access: BuildAccess }) {
  const { ready, failed, checking, retry, onFix } = useReadiness(project, computer, access)
  return (
    <SettingsSection title={ready.title} description={ready.says} {...(failed && { actions: <Button size="sm" onClick={retry}>Try again</Button> })}>
      <ReadyList {...ready} access={access} checking={checking} onRetry={retry} onFix={onFix} repositories={settingsPath(project)} idle={NO_PICKER} />
    </SettingsSection>
  )
}
