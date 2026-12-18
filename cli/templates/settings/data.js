import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

export function data(state) {
  return {
    [storeKey]: {
      digest: 'daily',
      mentions: true,
      teams: state.teams.filter(team => team.joined).map(team => team.id),
    },
  }
}

export function fresh() {
  return {
    [storeKey]: {
      digest: 'daily',
      mentions: false,
      teams: [],
    },
  }
}
