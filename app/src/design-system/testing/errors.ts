export const expectedErrors = () => {
  const before = console.error
  console.error = () => {}
  return () => { console.error = before }
}
