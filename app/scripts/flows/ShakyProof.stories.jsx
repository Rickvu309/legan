export default { title: 'Checks/Shaky Proof', tags: ['!autodocs'] }

export const FailsOnce = {
  render: () => <p>Throwaway proof story</p>,
  play: async () => {
    if (!localStorage.getItem('legan-shaky-proof')) {
      localStorage.setItem('legan-shaky-proof', '1')
      throw new Error('Throwaway proof: this story fails the first time on purpose')
    }
  },
}
