#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
PaddleOCR 预热脚本 - 首次运行时下载模型并验证
用法: python ocr_paddle_warmup.py
"""
import sys
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
PYTHON_LIBS = os.path.join(PROJECT_DIR, 'python_libs')
if os.path.exists(PYTHON_LIBS):
    sys.path.insert(0, PYTHON_LIBS)

os.environ['GLOG_minloglevel'] = '3'

import numpy as np

def main():
    print("=== PaddleOCR 预热 ===", flush=True)
    print(f"Python: {sys.version}", flush=True)
    print(f"python_libs: {PYTHON_LIBS} ({'exists' if os.path.exists(PYTHON_LIBS) else 'MISSING'})", flush=True)

    # 检查 paddleocr
    try:
        import paddleocr
        print(f"paddleocr: {paddleocr.__version__}", flush=True)
    except ImportError as e:
        print(f"ERROR: paddleocr 未安装: {e}", flush=True)
        sys.exit(1)

    # 检查 paddlepaddle
    try:
        import paddle
        print(f"paddlepaddle: {paddle.__version__}", flush=True)
    except ImportError as e:
        print(f"ERROR: paddlepaddle 未安装: {e}", flush=True)
        sys.exit(1)

    # 创建 OCR 实例 (首次会下载模型)
    print("\n正在创建 PaddleOCR 实例 (首次会下载模型，请耐心等待)...", flush=True)
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(
        use_angle_cls=True,
        lang='ch',
        show_log=False,
    )
    print("模型加载成功!", flush=True)

    # 用一张测试图片验证
    print("\n正在验证 OCR 功能...", flush=True)
    import cv2
    test_img = np.ones((100, 300, 3), dtype=np.uint8) * 255
    cv2.putText(test_img, "Test 123", (50, 60), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 0), 2)

    results = ocr.ocr(test_img, cls=True)
    if results and results[0]:
        print(f"验证成功! 识别到 {len(results[0])} 个文本区域", flush=True)
        for line in results[0]:
            print(f"  文本: {line[1][0]}, 置信度: {line[1][1]:.4f}", flush=True)
    else:
        print("警告: 测试图片未识别到文字 (可能正常)", flush=True)

    print("\n=== 预热完成! ===", flush=True)
    print("PaddleOCR 已就绪，可以正常使用 ocr_paddle.py", flush=True)


if __name__ == '__main__':
    main()
