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

import { progressCaseStage, TasksTab } from "./CaseDetail"

describe("progressCaseStage", () => {
  it("refreshes after a concurrent stage update and ignores repeated clicks while pending", async () => {
    let resolveRequest!: (response: Response) => void
    const fetchImpl = vi.fn(() => new Promise<Response>(resolve => {
      resolveRequest = resolve
    }))
    const toast = vi.fn()
    const onDone = vi.fn()
    const setLoading = vi.fn()
    const requestInFlight = { current: false }
    const request = {
      caseId: "case-1",
      nextStageLabel: "Signed",
      onDone,
      toast,
      requestInFlight,
      setLoading,
      token: "test-token",
      fetchImpl,
    }

    const firstClick = progressCaseStage(request)
    const repeatedClick = progressCaseStage(request)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith("/api/cases/case-1/progress-stage", expect.objectContaining({
      method: "POST",
    }))

    resolveRequest(new Response(null, { status: 409 }))
    await Promise.all([firstClick, repeatedClick])

    expect(toast).toHaveBeenCalledWith({
      title: "Stage was already updated — refreshing…",
    })
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({
      variant: "destructive",
    }))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(setLoading).toHaveBeenNthCalledWith(1, true)
    expect(setLoading).toHaveBeenLastCalledWith(false)
  })
})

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
    expect(blockedTask).toMatch(/<button[^>]*>Upload proof of funds<\/button>/)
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
    const blockedTask = markup.slice(markup.indexOf('id="task-blocked"'))
    expect(blockedTask).toContain("Blocked by")
    expect(blockedTask).toContain("Upload proof of funds")
    expect(blockedTask).toContain("Submit bond application")
    expect(blockedTask).not.toMatch(/<button[^>]*>Upload proof of funds<\/button>/)
    expect(markup).not.toMatch(/<button[^>]*>Complete<\/button>/)
    expect(markup).not.toMatch(/<button[^>]*>[\s\S]*Complete/)
  })

  it("shows current, removed, and unassigned task owners clearly", () => {
    tasksQuery.mockReturnValue({
      data: [
        {
          id: "current-owner",
          title: "Current owner task",
          assignedRole: "transfer_attorney",
          assignedUserId: "active-user",
          status: "pending",
          lane: "transfer_attorney",
          isBlocked: false,
          dependsOn: [],
          blockedBy: [],
        },
        {
          id: "removed-owner",
          title: "Removed owner task",
          assignedRole: "transfer_attorney",
          assignedUserId: "removed-user",
          status: "pending",
          lane: "transfer_attorney",
          isBlocked: false,
          dependsOn: [],
          blockedBy: [],
        },
        {
          id: "unassigned",
          title: "Unassigned task",
          assignedRole: "bond_attorney",
          assignedUserId: null,
          status: "pending",
          lane: "bond_attorney",
          isBlocked: false,
          dependsOn: [],
          blockedBy: [],
        },
      ],
      isLoading: false,
      refetch: vi.fn(),
    })

    const markup = renderToStaticMarkup(
      <TasksTab
        caseId="case-1"
        myRole="admin"
        parties={[
          { role: "transfer_attorney", userId: "active-user", name: "New Attorney", status: "active" },
          { role: "transfer_attorney", userId: "removed-user", name: "Previous Attorney", status: "removed" },
        ]}
      />,
    )

    expect(markup).toContain("New Attorney")
    expect(markup).toMatch(/Previous Attorney[\s\S]*Removed/)
    expect(markup).toContain("Unassigned")
  })
})
