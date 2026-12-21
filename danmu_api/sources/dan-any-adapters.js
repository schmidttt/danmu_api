// These sources retain downstream request scheduling. Only adapt the response payload.
import TencentSource from './tencent.js';
import YoukuSource from './youku.js';

export class TencentDanAnySource extends TencentSource {
  buildDanAnyPayload(comments) {
    return {
      adapterId: 'dan_any.adapter.tencent-json',
      payload: { barrage_list: comments },
      options: { platformTag: 'qq', extractLikes: true, preserveGradient: true },
    };
  }
}

export class YoukuDanAnySource extends YoukuSource {
  buildDanAnyPayload(comments) {
    return {
      adapterId: 'dan_any.adapter.youku-json',
      payload: { data: { result: JSON.stringify({ data: { result: comments } }) } },
      options: { platformTag: 'youku', extractLikes: true },
    };
  }
}
