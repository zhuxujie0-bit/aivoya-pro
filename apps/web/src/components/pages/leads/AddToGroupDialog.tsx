import { useState } from "react"
import { Loader2, Users } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  addLeadsToGroup, createCustomerGroup, type CustomerGroupSummary,
} from "@/lib/crm/groups-client"
import { useLanguage } from "@/i18n/LanguageProvider"

interface AddToGroupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Ids of the currently selected customers to add. */
  leadIds: readonly string[]
  /** The caller's existing groups, for the "existing group" picker. */
  groups: readonly CustomerGroupSummary[]
  apiBaseUrl?: string
  /** Called after a successful add so the page can refresh groups and clear the selection. */
  onDone: (group: CustomerGroupSummary) => void
}

type Mode = "existing" | "new"

// The parent mounts this only while open (see Leads.tsx), so `useState` initializers give every
// open a fresh form — no reset effect needed, and prior attempts never leak into the next.
export function AddToGroupDialog({ open, onOpenChange, leadIds, groups, apiBaseUrl, onDone }: AddToGroupDialogProps) {
  const { t } = useLanguage()
  const [mode, setMode] = useState<Mode>(groups.length > 0 ? "existing" : "new")
  const [selectedGroupId, setSelectedGroupId] = useState<string>(groups[0]?.id ?? "")
  const [newName, setNewName] = useState("")
  const [saving, setSaving] = useState(false)

  const config = { apiBaseUrl }
  const count = leadIds.length

  async function handleConfirm() {
    if (saving || count === 0) return
    setSaving(true)
    try {
      let group: CustomerGroupSummary
      if (mode === "new") {
        const name = newName.trim()
        if (!name) {
          toast.error(t("groups.groupNameRequired"))
          setSaving(false)
          return
        }
        const created = await createCustomerGroup(name, config)
        if (!created.ok) {
          toast.error(created.error.code === "group_duplicate" ? t("groups.duplicateGroup") : t("groups.addFailed"))
          setSaving(false)
          return
        }
        group = created.group
      } else {
        const existing = groups.find((entry) => entry.id === selectedGroupId)
        if (!existing) {
          toast.error(t("groups.addFailed"))
          setSaving(false)
          return
        }
        group = existing
      }

      const added = await addLeadsToGroup(group.id, [...leadIds], config)
      if (!added.ok) {
        toast.error(t("groups.addFailed"))
        setSaving(false)
        return
      }
      toast.success(t("groups.addedToGroup", { count, group: added.group.name }))
      onDone(added.group)
    } catch {
      toast.error(t("groups.addFailed"))
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users size={16} /> {t("groups.addToGroupTitle")}
          </DialogTitle>
          <DialogDescription>{t("groups.addToGroupDescription")}</DialogDescription>
        </DialogHeader>

        <RadioGroup value={mode} onValueChange={(value) => setMode(value as Mode)} className="gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <RadioGroupItem
                value="existing"
                id="add-to-group-existing"
                disabled={groups.length === 0}
              />
              <Label htmlFor="add-to-group-existing" className="text-body-sm">{t("groups.existingGroup")}</Label>
            </div>
            {groups.length === 0 ? (
              <p className="pl-6 text-caption text-sand-500">{t("groups.noGroupsYet")}</p>
            ) : (
              <div className="pl-6">
                <Select
                  value={selectedGroupId}
                  onValueChange={setSelectedGroupId}
                  disabled={mode !== "existing"}
                >
                  <SelectTrigger className="h-9 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name} · {group.memberCount} {t("groups.memberCountSuffix")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <RadioGroupItem value="new" id="add-to-group-new" />
              <Label htmlFor="add-to-group-new" className="text-body-sm">{t("groups.createNew")}</Label>
            </div>
            <div className="pl-6">
              <Input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                onFocus={() => setMode("new")}
                maxLength={120}
                placeholder={t("groups.groupNamePlaceholder")}
                aria-label={t("groups.groupName")}
                disabled={mode !== "new"}
              />
            </div>
          </div>
        </RadioGroup>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("groups.cancel")}
          </Button>
          <Button onClick={handleConfirm} disabled={saving || count === 0}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            {t("groups.confirmAdd")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
