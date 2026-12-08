import { apiRequest } from './api.js';

const JOB_POLL_MS = 1000;

/**
 * 边生成边回调 onText(已生成的全文)，结束时返回任务的最终状态。
 * 流式连接意外中断（网络或代理不支持）时改为轮询，最终结果以服务端任务状态为准；onPoll(第几次检查)。
 */
export function streamJob(jobId, { onText, onPoll }) {
  return new Promise((resolve, reject) => {
    const source = new EventSource(`/api/process/jobs/${jobId}/stream`);
    let text = '';
    source.addEventListener('snapshot', (event) => {
      text = JSON.parse(event.data).text;
      onText(text);
    });
    source.addEventListener('delta', (event) => {
      text += JSON.parse(event.data).text;
      onText(text);
    });
    source.addEventListener('done', (event) => {
      source.close();
      resolve(JSON.parse(event.data).job);
    });
    source.onerror = () => {
      source.close();
      waitForJob(jobId, onPoll).then(resolve, reject);
    };
  });
}

async function waitForJob(jobId, onPoll) {
  let pollCount = 0;
  while (true) {
    pollCount += 1;
    const data = await apiRequest(`/api/process/jobs/${jobId}`);
    if (data.job.status !== 'processing') return data.job;
    onPoll(pollCount);
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
  }
}
