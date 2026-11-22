import { Chart, registerables } from 'chart.js';
import { Chart as ChartJSNode } from 'chart.js/auto';
import { Canvas, FontLibrary, loadImage } from 'skia-canvas';
import 'chartjs-adapter-moment';
import { assetsRootPath } from '@/config';
import { assetErrorImageBuffer } from '@/image/utils';
import { destroyChartButKeepingCanvas } from './utils';
import { beginChartRender } from '@/monitoring/memoryMonitor';

// 2. 注册 Chart.js 所有组件
Chart.register(...registerables);

// 3. 强制使用 `basic` platform，避免 DOM 相关错误
// ChartJSNode.defaults.platform = 'basic';

// 4. 配置字体（如果有的话）
FontLibrary.use("old", [`${assetsRootPath}/Fonts/old.ttf`]);

// 5. 定义参数接口
interface drawTimeLineChartOptions {
  start: Date;
  end: Date;
  setStartToZero?: boolean;
  setYStartToZero?: boolean;
  useSegmentDash?: boolean;
  hideSegmentGapMinutes?: number;
  excludeFirst24h?: boolean;
  data: {
    datasets: any[];
  };
}

// 6. 主函数：生成时间轴图表
export async function drawTimeLineChart(
  {
    start, end, setStartToZero = false, setYStartToZero = true, useSegmentDash = true,
    hideSegmentGapMinutes, excludeFirst24h = false, data,
  }: drawTimeLineChartOptions,
  displayLabel = false
) {
  const width = 800;
  const height = 900;

  // 7. 创建 skia-canvas 实例
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d');

  let highest = -Infinity;
  let highestSeriesMinimum = -Infinity;
  let laterMinimum = Infinity;
  let laterMaximum = -Infinity;
  // 歌榜用首日之后的分数确定纵轴范围，数据不足时使用全部分数。
  const rangeStart = excludeFirst24h ? start.getTime() + 24 * 60 * 60 * 1000 : Infinity;
  for (const dataset of data.datasets) {
    let seriesMinimum = Infinity;
    for (const { x, y } of dataset.data) {
      if (!Number.isFinite(y)) continue;
      seriesMinimum = Math.min(seriesMinimum, y);
      highest = Math.max(highest, y);
      if (excludeFirst24h && Number(x) >= rangeStart) {
        laterMinimum = Math.min(laterMinimum, y);
        laterMaximum = Math.max(laterMaximum, y);
      }
    }
    if (seriesMinimum < Infinity) {
      highestSeriesMinimum = Math.max(highestSeriesMinimum, seriesMinimum);
    }
  }

  let yMin = setYStartToZero || highestSeriesMinimum < 1000 ? 0 : (highestSeriesMinimum - 1000) * 0.9;
  let yMax = Number.isFinite(highest) ? (highest + 1000) * 1.1 : 1100;
  if (laterMinimum < Infinity) {
    const margin = Math.max((laterMaximum - laterMinimum) * 0.1, 1000);
    yMin = Math.max(0, laterMinimum - margin);
    yMax = laterMaximum + margin;
  }
  if (useSegmentDash) {
    const borderDash = (context: any) => {
      const diffHours = (context.p1.parsed.x - context.p0.parsed.x) / (1000 * 60 * 60)
      return diffHours > 2 ? [6, 4] : []
    }
    data.datasets.forEach((dataset: any) => {
      dataset.segment = { ...dataset.segment, borderDash }
    })
  }

  if (hideSegmentGapMinutes > 0) {
    const gapLimit = hideSegmentGapMinutes * 60 * 1000;
    for (const dataset of data.datasets) {
      dataset.segment = {
        ...dataset.segment,
        borderColor: (segment) => (
          segment.p1.parsed.x - segment.p0.parsed.x > gapLimit ? 'transparent' : undefined
        ),
      };
    }
  }

  // 9. 配置 Chart.js 选项
  const options = {
    plugins: {
      legend: {
        labels: {
          font: {
            size: 20,
          },
        },
        display: displayLabel,
      },
    },
    scales: {
      x: {
        type: 'time',
        time: {
          unit: 'day',
        },
        min: start,
        max: end,
        display: !setStartToZero,
      },
      y: {
        min: yMin,
        max: yMax,
      },
    },
  };

  // 10. Chart.js 配置
  const config = {
    type: 'line' as const,
    data,
    options: {
      ...options,
      responsive: false, // 重要：关闭 Chart.js 自适应模式
      animation: false,
    },
  };

  let chart: Chart | undefined;
  const completeChartRender = beginChartRender();
  let failed = false;
  try {
    // 11. 生成 Chart.js 图表
    chart = new Chart(ctx as any, config as any);
    // 12. 返回 skia-canvas 的 Image 对象
    return canvas
  } catch (e) {
    failed = true;
    console.error(e);
    return loadImage(assetErrorImageBuffer);
  } finally {
    destroyChartButKeepingCanvas(chart);
    completeChartRender(failed);
  }
}
