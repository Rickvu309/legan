import { useMemo } from 'react'
import type { Requirement, TestStatus } from '../../../../../shared/index.ts'
import { Menu, Tag, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { useRecords } from '../kit/useEdits.ts'
import { RESULT, TEXT_CHANGED, TO_CONFIRM } from './marks.tsx'
import { awaitsConfirm, countsAs, coverageOf, type Coverage } from './model.ts'
import { openNewTestCase } from './NewTestCase.tsx'
import { useLast } from './store.ts'

export function useCoverage(requirement: Pick<Requirement, 'id' | 'project' | 'criteria'>): ReadonlyMap<string, Coverage> {
  const cases = useRecords('testCases', requirement.project)
  const lastOf = useLast(requirement.project)
  return useMemo(() => new Map(requirement.criteria.map(one => [one.id, coverageOf(one.id, requirement, cases, lastOf)])), [requirement, cases, lastOf])
}

const countText = (n: number): string => n === 1 ? '1 test' : `${n} tests`

type CriterionTestsProps = { requirement: Pick<Requirement, 'id' | 'project'>; criterion: string; coverage: Coverage | undefined }

export function CriterionTests({ requirement, criterion, coverage }: CriterionTestsProps) {
  const menu = usePopover<HTMLButtonElement>()
  const write = () => openNewTestCase({ project: requirement.project, requirements: [requirement.id], criterion })
  if (!coverage || coverage.state === 'none') return <Tag as="button" className="tst-cover" onClick={write}>Add test</Tag>
  const state: TestStatus = coverage.state
  const { tone, icon, label } = RESULT[state]
  return (
    <>
      <Tag ref={menu.ref} as="button" className="tst-cover" tone={tone} icon={icon} aria-label={`${countText(coverage.cases.length)}, ${label.toLowerCase()}`} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{countText(coverage.cases.length)}</Tag>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={340} label="Test cases" items={[
          ...coverage.cases.map(({ testCase, last }) => {
            const found = RESULT[countsAs(last)]
            return { id: testCase.id, label: testCase.title, icon: found.icon, trail: awaitsConfirm(last) ? TO_CONFIRM : last.changed ? TEXT_CHANGED : found.label, onSelect: () => navigate(recordPath('testCase', testCase.key)) }
          }),
          { separator: true },
          { id: 'new', label: 'New test case…', icon: 'plus', onSelect: write },
        ]} />
      )}
    </>
  )
}
