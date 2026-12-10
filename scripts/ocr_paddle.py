#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
PaddleOCR 批处理脚本 (v2.7.x)
用法:
  单图: python ocr_paddle.py <imagePath> [outputJsonPath]
  批处理: python ocr_paddle.py --batch <imagePath1> <imagePath2> ... [--output <outputJsonPath>]

输出格式与 ocr_upscale.js / ocr_single_region.js 完全对齐:
  { image, confidence, text, words: [{text, confidence, bbox: {x0,y0,x1,y1}}] }
  批处理: [ {image, confidence, text, words}, ... ]

stdout 纯 JSON (哨兵分隔)，日志走 stderr。
"""
import sys
import os
import json
import logging

# 抑制 paddle 日志输出到 stdout
logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
os.environ['GLOG_minloglevel'] = '3'

# 将 python_libs 加入路径
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
PYTHON_LIBS = os.path.join(PROJECT_DIR, 'python_libs')
if os.path.exists(PYTHON_LIBS):
    sys.path.insert(0, PYTHON_LIBS)

import cv2
import numpy as np


def load_image_robust(image_path):
    """读取图片，处理 PNG alpha 通道，合成到白底。"""
    img = cv2.imdecode(np.fromfile(image_path, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError(f"无法读取图片: {image_path}")

    if len(img.shape) == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    elif img.shape[2] == 4:
        # alpha 通道合成到白底
        bgr = img[:, :, :3]
        alpha = img[:, :, 3:4].astype(np.float32) / 255.0
        white = np.ones_like(bgr, dtype=np.float32) * 255
        img = (bgr.astype(np.float32) * alpha + white * (1 - alpha)).astype(np.uint8)
    elif img.shape[2] == 3:
        pass  # 已经是 BGR
    else:
        img = cv2.cvtColor(img, cv2.COLOR_BGR2BGR)

    return img


def polys_to_bbox(box):
    """将 PaddleOCR 2.x 四点坐标 (4x2 array) 转为轴对齐 bbox {x0,y0,x1,y1}。"""
    xs = [p[0] for p in box]
    ys = [p[1] for p in box]
    return {
        'x0': int(min(xs)),
        'y0': int(min(ys)),
        'x1': int(max(xs)),
        'y1': int(max(ys))
    }


def ocr_single_image(ocr_engine, image_path):
    """对单张图片做 OCR，返回与现有脚本对齐的格式。"""
    img = load_image_robust(image_path)

    # PaddleOCR 2.7.x: 使用 ocr()
    results = ocr_engine.ocr(img, cls=True)

    text_parts = []
    words = []
    confidences = []

    if results and results[0]:
        for line in results[0]:
            box = line[0]      # [[x1,y1], [x2,y2], [x3,y3], [x4,y4]]
            text = line[1][0]  # 文本
            conf = line[1][1]  # 置信度 (0~1)

            confidences.append(conf)
            text_parts.append(text)
            words.append({
                'text': text,
                'confidence': round(conf * 100, 2),
                'bbox': polys_to_bbox(box)
            })

    avg_conf = round(sum(confidences) / len(confidences) * 100, 2) if confidences else 0.0

    return {
        'image': os.path.basename(image_path),
        'confidence': avg_conf,
        'text': '\n'.join(text_parts),
        'words': words
    }


def create_ocr_engine():
    """创建 PaddleOCR 实例，最小化参数。"""
    from paddleocr import PaddleOCR

    ocr = PaddleOCR(
        use_angle_cls=True,
        lang='ch',
        show_log=False,
    )
    return ocr


def main():
    args = sys.argv[1:]

    if not args:
        print("用法: python ocr_paddle.py <imagePath> [outputJsonPath]", file=sys.stderr)
        print("批处理: python ocr_paddle.py --batch <img1> <img2> ... [--output <out.json>]", file=sys.stderr)
        sys.exit(1)

    batch_mode = False
    output_path = None
    image_paths = []

    i = 0
    while i < len(args):
        if args[i] == '--batch':
            batch_mode = True
            i += 1
        elif args[i] == '--output':
            output_path = args[i + 1]
            i += 2
        else:
            image_paths.append(args[i])
            i += 1

    # 单图模式: 第一个参数是图片，第二个是可选的输出路径（.json 结尾判定为输出路径）
    if not batch_mode and len(image_paths) == 2 and image_paths[1].endswith('.json'):
        output_path = image_paths[1]
        image_paths = [image_paths[0]]

    if not image_paths:
        print("错误: 未提供图片路径", file=sys.stderr)
        sys.exit(1)

    # 验证图片路径
    for p in image_paths:
        if not os.path.exists(p):
            print(f"错误: 图片不存在: {p}", file=sys.stderr)
            sys.exit(1)

    # 创建 OCR 引擎 (只加载一次)
    print("加载 PaddleOCR 模型...", file=sys.stderr)
    ocr_engine = create_ocr_engine()
    print(f"模型加载完成，开始识别 {len(image_paths)} 张图片", file=sys.stderr)

    # 批处理 OCR
    results = []
    for idx, img_path in enumerate(image_paths):
        print(f"[{idx + 1}/{len(image_paths)}] 正在识别: {os.path.basename(img_path)}", file=sys.stderr)
        result = ocr_single_image(ocr_engine, img_path)
        results.append(result)
        print(f"  -> confidence: {result['confidence']}, words: {len(result['words'])}", file=sys.stderr)

    # 输出 JSON (哨兵分隔，保证 stdout 纯净)
    output = results[0] if len(results) == 1 else results
    json_str = json.dumps(output, ensure_ascii=False, indent=2)

    # 哨兵分隔符
    sys.stdout.write("===OCR_JSON===\n")
    sys.stdout.write(json_str)
    sys.stdout.write("\n")
    sys.stdout.flush()

    # 保存到文件
    if output_path:
        with open(output_path, 'w', encoding='utf-8') as f:
            json.dump(output, f, ensure_ascii=False, indent=2)
        print(f"已保存 OCR 结果: {output_path}", file=sys.stderr)


if __name__ == '__main__':
    main()
