"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ChannelArtField } from "./ChannelArtField";
import { apiError, fieldLabelClass, type PortalChannel } from "./shared";

export function SettingsTab({
  channel,
  onSaved,
}: {
  channel: PortalChannel;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState(channel.name);
  const [genre, setGenre] = useState(channel.genre ?? "");
  const [description, setDescription] = useState(channel.description ?? "");
  const [busy, setBusy] = useState(false);

  // Reset the form when switching channels (not on every background refresh).
  useEffect(() => {
    setName(channel.name);
    setGenre(channel.genre ?? "");
    setDescription(channel.description ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/api/portal/channels/${channel.id}`, {
        name: name.trim(),
        genre: genre.trim(),
        description: description.trim(),
      });
      toast({ title: "Channel updated" });
      onSaved();
    } catch (err) {
      toast({
        title: "Couldn\u2019t save",
        description: apiError(err, "Check the fields and try again"),
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-3">
        <h2 className="text-[13px] font-extrabold">Channel art</h2>
        <ChannelArtField
          channelId={channel.id}
          kind="poster"
          label="Channel tile"
          spec="Square, 1:1. Best at 1080 × 1080 px."
          where="Shown in Find your channel on the website and the TV app. Keep the logo and words in the middle; corners may be covered by the channel number."
          url={channel.artwork_url ?? null}
          onChanged={onSaved}
        />
        <ChannelArtField
          channelId={channel.id}
          kind="banner"
          label="Banner"
          spec="Wide, 16:9. Best at 1920 × 1080 px."
          where="Shown behind the channel on the TV app and the channel page. Keep faces and words away from the left third, where the title sits."
          url={channel.banner_url ?? null}
          onChanged={onSaved}
        />
      </div>
    <form onSubmit={save} className="space-y-4">
      <Input label="Channel name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={255} />
      <Input label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)} maxLength={100} />
      <label className="block">
        <span className={fieldLabelClass}>Description</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={2000}
          rows={4}
          className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent"
        />
      </label>
      <p className="text-[12px] text-itv-muted">
        The web address, Premium status and on-air controls are managed by the network. Contact
        the network team to change them.
      </p>
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save changes"}
      </Button>
    </form>
    </div>
  );
}
