import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const { tasksQuery, updateTask } = vi.hoisted(() => ({
  tasksQuery: vi.fn(),
  updateTask: vi.fn(),
}))

vi.mock("@workspace/api-client-react", async importOriginal => {
  const actual = await importOriginal<typeof import("@workspace/api-client-react")>()

  return {
    ...actual,
    useGetCaseTasks: tasksQuery,
    useUpdateCaseTask: updateTask,
  }
})

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}))

import { TasksTab } from "./CaseDetail"

describe("TasksTab", () => {
  beforeEach(() => {
    updateTask.mockReturnValue({ mutateAsync: vi.fn() })
  })

  it("disables blocked tasks, explains the blocker, and keeps unblocked tasks actionable", () => {
    tasksQuery.mockReturnValue({
      data: [
        {
          id: "prerequisite",
          title: "Upload proof of funds",
          assignedRole: "buyer",
          status: "pending",
          isBlocked: false,
          dependsOn: [],
          blockedBy: [],
        },
        {
          id: "blocked",
          title: "Submit bond application",
          assignedRole: "buyer",
          status: "pending",
          isBlocked: true,
          dependsOn: ["prerequisite"],
          blockedBy: [{ id: "prerequisite", title: "Upload proof of funds" }],
        },
      ],
      isLoading: false,
      refetch: vi.fn(),
    })

    const markup = renderToStaticMarkup(
      <TasksTab caseId="case-1" myRole="buyer" />,
    )
    const readyTask = markup.slice(
      markup.indexOf('id="task-prerequisite"'),
      markup.indexOf('id="task-blocked"'),
    )
    const blockedTask = markup.slice(markup.indexOf('id="task-blocked"'))

    expect(blockedTask).toContain("Submit bond application")
    expect(blockedTask).toMatch(/Blocked by[\s\S]*Upload proof of funds/)
    expect(blockedTask).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*Complete/)
    expect(readyTask).toContain("Upload proof of funds")
    expect(readyTask).toMatch(/<button[^>]*>Complete<\/button>/)
    expect(readyTask).not.toContain('disabled=""')
  })

  it("keeps blocked and unblocked pending tasks read-only when the case is cancelled", () => {
    tasksQuery.mockReturnValue({
      data: [
        {
          id: "prerequisite",
          title: "Upload proof of funds",
          assignedRole: "buyer",
          status: "pending",
          isBlocked: false,
          dependsOn: [],
          blockedBy: [],
        },
        {
          id: "blocked",
          title: "Submit bond application",
          assignedRole: "buyer",
          status: "pending",
          isBlocked: true,
          dependsOn: ["prerequisite"],
          blockedBy: [{ id: "prerequisite", title: "Upload proof of funds" }],
        },
      ],
      isLoading: false,
      refetch: vi.fn(),
    })

    const markup = renderToStaticMarkup(
      <TasksTab caseId="case-1" myRole="buyer" cancelled />,
    )

    expect(markup).toContain(
      "This case was cancelled. Tasks are shown for reference only and can no longer be actioned.",
    )
    expect(markup).toContain("Upload proof of funds")
    expect(markup).toContain("Submit bond application")
    expect(markup).not.toMatch(/<button[^>]*>Complete<\/button>/)
    expect(markup).not.toMatch(/<button[^>]*>[\s\S]*Complete/)
  })
})