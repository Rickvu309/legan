import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

export function data(state) {
  return {
    [storeKey]: {
      id: feature.key + '-1',
      title: feature.label + ' brief',
      description: 'Capture key context, review open decisions and share updates with the team.',
      status: 'in-progress',
      priority: 'high',
      updated: 'Today',
      activity: [
        { id: 'ev-1', who: state.session.me, action: 'created this brief', time: 'Today' },
      ],
    },
  }
}

export function fresh() {
  return { [storeKey]: null }
}
