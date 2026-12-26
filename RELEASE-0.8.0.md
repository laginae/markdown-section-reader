# Markdown 目录与朗读 0.8.0

- Qoder、Cursor 和 VS Code 的 Markdown 朗读支持单次跟读、循环本句及编辑器选区、每句播放 2 / 3 / 5 遍，可暂停、跳过间隔或退出。
- 可在本机预览本节或编辑器选区的实际朗读文字，另有“只读选区”入口。选区无法核对时不扩大范围。
- 预览悬浮栏可选配三个附加按钮，默认不增加按钮。
- 同步 Cozy Read Aloud 2.4.0 与核心 0.6.0 的分句和术语处理。长句可能拆成小段。逐句合成可能增加首次请求次数，重播复用现有音频。仅支持 Markdown，不新增 PDF 阅读器。

Download the VSIX to update the Markdown reader. Shadowing is off by default. Repeats reuse audio; sentence preparation may increase initial requests. Text previews stay inside the IDE and do not request speech.
