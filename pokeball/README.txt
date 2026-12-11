精灵球 MuJoCo 资产

1. 直接测试: python -m mujoco.viewer --mjcf=demo.xml
2. 集成: 将 pokeball.xml、pokeball.obj 和 pokeball_albedo.png 放到项目资源目录，在主 MJCF 根元素内添加 <include file="pokeball.xml"/>。如果主模型设了 compiler meshdir / texturedir / assetdir，请按主模型的资产解析路径调整两个 file 属性。
3. 默认 body= pokeball, free joint= pokeball_free, grasp site= pokeball_grasp。半径 45 mm，质量 80 g，按钮朝 +X，Z 向上。
4. 抓取时移动 body 或通过外部约束控制；释放时使用自由关节速度。碰撞球不含按钮凸起。
5. 碰撞参数为起始值，反弹效果取决于接触求解器、地板材料和时间步长。贴图使用 OBJ 显式 UV。
6. preview.png 为程序化外观预览，不是 MuJoCo 真机截图。当前环境无 MuJoCo，XML/OBJ/PNG 已做静态校验，尚未进行运行验证。
