import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Project } from "@/types"

import TimeTrackingPage from "./index"

const state = vi.hoisted(() => ({ projects: [] as unknown[] }))

vi.mock("@/hooks/use-page-header", () => ({ usePageHeader: vi.fn() }))
vi.mock("@/hooks/queries", () => ({ useProjects: () => ({ data: state.projects, isLoading: false }) }))
vi.mock("./_components/project-list", () => ({
  ProjectList: ({ projects, onSelect }: { projects: Project[]; onSelect: (project: Project) => void }) => (
    <>
      {projects.map((project) => (
        <button key={project.id} type="button" onClick={() => onSelect(project)}>
          {project.name}
        </button>
      ))}
    </>
  ),
}))
vi.mock("./_components/time-entry-list", () => ({
  TimeEntryList: ({ project }: { project: Project }) => (
    <div data-testid="panel">{project.isArchived ? "archived" : "active"}</div>
  ),
}))

describe("<TimeTrackingPage> - archiving the selected project", () => {
  beforeEach(() => {
    state.projects = [{ id: "project-1", name: "Website redesign", isArchived: false }]
  })

  it("marks the panel archived once the project has left the list", () => {
    const { rerender } = render(<TimeTrackingPage />)
    fireEvent.click(screen.getByText("Website redesign"))
    expect(screen.getByTestId("panel")).toHaveTextContent("active")

    state.projects = []
    rerender(<TimeTrackingPage />)

    expect(screen.getByTestId("panel")).toHaveTextContent("archived")
  })
})
