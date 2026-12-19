import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { type Asset, allFiles } from './assets';
import { assetURL } from './routes';
import {
  filterDuplicateUploadFiles,
  type Request,
  type UploadTask,
  uploadFile,
} from './uploads';

export function useUploads({
  me,
  request,
  setError,
  onUploaded,
}: {
  me: { csrf_token?: string } | null;
  request: Request;
  setError: (message: string) => void;
  onUploaded: () => void;
}) {
  const navigate = useNavigate();
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const uploadRunning = useRef(false);
  const uploadAbort = useRef<AbortController | null>(null);

  async function processUploads(tasks: UploadTask[], filterDuplicates = false) {
    if (!me || uploadRunning.current) return;
    uploadRunning.current = true;
    const controller = new AbortController();
    uploadAbort.current = controller;
    setError('');
    setProgress(0);
    const update = () => setUploadTasks((current) => [...current]);
    let nextTask = 0;
    const worker = async () => {
      while (nextTask < tasks.length) {
        const task = tasks[nextTask++];
        task.state = 'uploading';
        update();
        try {
          await uploadFile(
            task,
            me.csrf_token ?? '',
            request,
            (value) => {
              task.progress = value;
              setProgress(value);
              update();
            },
            controller.signal,
          );
          task.state = 'completed';
        } catch {
          task.state = 'failed';
        }
        update();
      }
    };
    try {
      if (filterDuplicates) {
        const retained = new Set(
          await filterDuplicateUploadFiles(tasks.map((task) => task.file)),
        );
        tasks = tasks.filter((task) => retained.has(task.file));
        setUploadTasks(tasks);
      }
      await Promise.all(
        Array.from({ length: Math.min(10, tasks.length) }, () => worker()),
      );
      const lastAsset = [...tasks]
        .reverse()
        .find((task) => task.state === 'completed')?.session?.asset_id;
      if (lastAsset) {
        const asset = await request<Asset>(`/api/v1/assets/${lastAsset}`);
        const destination =
          tasks.find((task) => task.session?.asset_id === lastAsset)?.groupId ??
          'default';
        onUploaded();
        navigate(
          assetURL(
            asset.asset_id,
            false,
            destination === 'default' ? 'library' : 'groups',
            { ...allFiles, groupIds: [destination] },
            1,
            'all',
          ),
        );
      }
    } catch (error) {
      setError((error as Error).message);
    } finally {
      uploadAbort.current = null;
      uploadRunning.current = false;
      setProgress(null);
    }
  }

  function cancelUploads() {
    uploadAbort.current?.abort();
  }

  function upload(files: File[], destination = 'default') {
    if (uploadRunning.current) return;
    const tasks: UploadTask[] = files.map((file) => ({
      id: crypto.randomUUID(),
      groupId: destination,
      file,
      state: 'waiting',
      progress: 0,
    }));
    setUploadTasks([]);
    void processUploads(tasks, true);
  }

  return { progress, uploadTasks, processUploads, cancelUploads, upload };
}
