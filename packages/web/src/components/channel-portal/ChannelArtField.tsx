"use client";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { apiError, fieldLabelClass } from "./shared";

/**
 * One piece of channel art: shows what's there, and takes a new image either
 * from this device or from a web address.
 */
export function ChannelArtField(props: {
  channelId: string;
  kind: "poster" | "banner";
  label: string;
  spec: string;
  where: string;
  url: string | null;
  onChanged: () => void;
}) {
  const { channelId, kind, label, spec, where, url, onChanged } = props;
  const { toast } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  const done = (title: string) => {
    toast({ title });
    setLink("");
    onChanged();
  };
  const fail = (err: unknown) => toast({ title: "Couldn’t save the image", description: apiError(err, "Use a JPG, PNG or WebP up to 10 MB"), variant: "error" });

  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) {
      toast({ title: "That image is over 10 MB", variant: "error" });
      return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append("image", f);
      await api.post(`/api/portal/channels/${channelId}/art/${kind}`, body);
      done(`${label} updated`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  const importLink = async () => {
    setBusy(true);
    try {
      await api.post(`/api/portal/channels/${channelId}/art/${kind}`, { url: link.trim() });
      done(`${label} updated`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/portal/channels/${channelId}`, kind === "poster" ? { artworkUrl: null } : { bannerUrl: null });
      done(`${label} removed`);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  };

  return (
    <div className="border border-itv-border bg-itv-surface p-4">
      <p className={fieldLabelClass}>{label}</p>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className={`shrink-0 overflow-hidden bg-itv-surface3 ${kind === "poster" ? "aspect-[2/3] w-28" : "aspect-video w-52"}`}>
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="grid h-full place-items-center px-2 text-center text-[11px] text-itv-faint">No image yet</div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-3 text-[12px]">
          <p className="text-itv-muted">
            {spec} {where}
          </p>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => file.current?.click()}>
              {busy ? "Saving…" : url ? "Replace image" : "Upload image"}
            </Button>
            {url ? (
              confirmRemove ? (
                <button type="button" onClick={remove} disabled={busy} className="font-bold text-itv-live disabled:opacity-40">Confirm remove?</button>
              ) : (
                <button type="button" onClick={() => setConfirmRemove(true)} className="text-itv-muted hover:text-itv-live">Remove</button>
              )
            ) : null}
          </div>
          <div className="flex gap-2">
            <input
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="Or paste an image's web address (https://…)"
              aria-label={`${label} web address`}
              className="h-10 min-w-0 flex-1 border border-itv-border bg-itv-surface2 px-3 text-sm outline-none placeholder:text-itv-faint focus:border-itv-muted"
            />
            <Button type="button" variant="ghost" disabled={busy || !link.trim()} onClick={importLink}>Use it</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
