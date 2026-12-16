import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';

export function NewMeetingDialog({
  open,
  onOpenChange,
  initialTitle,
  startRecording = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTitle?: string;
  startRecording?: boolean;
}) {
  const [title, setTitle] = React.useState(initialTitle || '');
  const [description, setDescription] = React.useState('');
  const [tagInput, setTagInput] = React.useState('');
  const [tags, setTags] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  React.useEffect(() => {
    if (open) {
      setTitle(initialTitle || '');
      setDescription('');
      setTags([]);
      setTagInput('');
      setError(null);
    }
  }, [open, initialTitle]);

  const addTag = () => {
    const value = tagInput.trim().replace(/^#/, '');
    if (!value || tags.includes(value) || tags.length >= 10) {
      setTagInput('');
      return;
    }
    setTags([...tags, value]);
    setTagInput('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const meeting = await api.createMeeting({
        title: title.trim() || undefined,
        description: description.trim() || undefined,
        tags,
      });
      await queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success('Meeting created', 'Start recording when everyone is ready.');
      onOpenChange(false);
      navigate(startRecording ? `/record?meeting=${meeting._id}` : `/meetings/${meeting._id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the meeting.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a meeting</DialogTitle>
          <DialogDescription>
            This creates a real meeting record. Recording only begins when you press start on the next screen.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <Field label="Title" htmlFor="meeting-title" hint="Leave blank to start with “Untitled meeting”.">
            <Input
              id="meeting-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Weekly product sync"
              maxLength={160}
              autoFocus
            />
          </Field>

          <Field label="Description" htmlFor="meeting-description">
            <Textarea
              id="meeting-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is this meeting about? (optional)"
              maxLength={4000}
            />
          </Field>

          <Field label="Tags" htmlFor="meeting-tags">
            <div className="flex gap-2">
              <Input
                id="meeting-tags"
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',') {
                    event.preventDefault();
                    addTag();
                  }
                }}
                placeholder="launch, billing, customer…"
                maxLength={40}
              />
              <Button type="button" variant="outline" onClick={addTag}>
                Add
              </Button>
            </div>
            {tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="gap-1">
                    {tag}
                    <button type="button" onClick={() => setTags(tags.filter((item) => item !== tag))}>
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </Field>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={loading}>
              {!loading && <Plus className="h-4 w-4" />}
              Create meeting
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
