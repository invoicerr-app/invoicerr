import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useProjects } from "@/hooks/queries"
import { usePageHeader } from "@/hooks/use-page-header"
import type { Project } from "@/types"

import { ProjectList } from "./_components/project-list"
import { TimeEntryList } from "./_components/time-entry-list"

/**
 * Time tracking & project billing. Two panels, generic on
 * purpose the way every other CRUD screen in this app is (articles, clients): the left/top one lists
 * Projects (this company's billing buckets per client — see Project's own schema comment for why that
 * layer exists), the bottom one shows the SELECTED project's own logged time and is where an invoice
 * gets generated from a subset of its unbilled entries.
 */
export default function TimeTrackingPage() {
  const { t } = useTranslation()
  usePageHeader(t("sidebar.navigation.timeTracking"))

  const [showArchived, setShowArchived] = useState(false)
  // Archived ones are always fetched: a project archived while selected must be known as such.
  const { data: allProjects = [], isLoading } = useProjects({ includeArchived: true })
  const projects = showArchived ? allProjects : allProjects.filter((project) => !project.isArchived)
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)

  // Keeps the selected project's own data fresh after an edit (rate change, archive) without a second
  // fetch: "read the live row back out of the list query" rather than a snapshot taken when the row was
  // picked. A selected project that is gone from the list takes no new time.
  const liveSelectedProject = selectedProject
    ? (allProjects.find((project) => project.id === selectedProject.id) ?? {
        ...selectedProject,
        isArchived: true,
      })
    : null

  return (
    <div className="page-content space-y-8" data-cy="time-tracking-page">
      <div className="flex items-center justify-end gap-2">
        <Switch id="show-archived-projects" checked={showArchived} onCheckedChange={setShowArchived} />
        <Label htmlFor="show-archived-projects">{t("timeTracking.projects.showArchived")}</Label>
      </div>

      <ProjectList
        projects={projects}
        loading={isLoading}
        selectedProjectId={liveSelectedProject?.id}
        onSelect={setSelectedProject}
      />

      {liveSelectedProject && <TimeEntryList project={liveSelectedProject} />}
    </div>
  )
}
