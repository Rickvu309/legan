export default { title: 'Checks/Shaky Proof', tags: ['!autodocs'] }

export const FailsEveryTime = {
  render: () => <p>Throwaway proof story</p>,
  play: async () => {
    throw new Error('Throwaway proof: this story fails every time on purpose')
  },
}
