import { useEffect, useRef, useState } from "react";
import { baseName, canvasToBlob, downloadBlob } from "../utils";

export default function MediaViewer({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [rate, setRate] = useState(1);
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(file.name);

  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate]);

  const grabFrame = async () => {
    const v = ref.current as HTMLVideoElement;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    downloadBlob(await canvasToBlob(c, "image/png"), `${baseName(file.name)}-${v.currentTime.toFixed(1)}s.png`);
  };

  if (!url) return null;
  return (
    <div className="editor media-viewer">
      <div className="toolbar">
        <div className="group">
          <span className="group-label">Speed</span>
          {[0.5, 1, 1.25, 1.5, 2].map((r) => (
            <button key={r} className={"btn" + (rate === r ? " on" : "")} onClick={() => setRate(r)}>{r}×</button>
          ))}
        </div>
        {isVideo && (
          <div className="group">
            <button className="btn" onClick={grabFrame}>Save current frame as image</button>
          </div>
        )}
      </div>
      <div className="media-stage">
        {failed ? (
          <div className="error">This device can't play this format. Try converting it to MP4 or MP3 first.</div>
        ) : isVideo ? (
          <video ref={ref} src={url} controls onError={() => setFailed(true)} />
        ) : (
          <audio ref={ref} src={url} controls onError={() => setFailed(true)} />
        )}
      </div>
    </div>
  );
}
