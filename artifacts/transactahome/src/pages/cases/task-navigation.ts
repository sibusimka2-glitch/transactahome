export function revealAndScrollToTask(
  taskId: string,
  revealAllTasks: () => void,
) {
  revealAllTasks()
  window.history.replaceState(null, "", `#task-${taskId}`)
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document
        .getElementById(`task-${taskId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" })
    })
  })
}