"""Pikachu V1's non-humanoid VRM bone bindings."""

EXTRA_BONES = {"Tail1": "tail_yaw_link"}

# Degrees about Tail1's local x, y, z axes, applied before robot motion.
TAIL_OFFSET = (20.0, 0.0, 0.0)

EAR_SPRING_ROOTS = ("Ear1_L", "Ear1_R")
EAR_SPRING_STIFFNESS = 3.0  # Higher values make the ears stiffer.
EAR_SPRING_DRAG = 0.8  # Higher values damp the motion faster.

# V1's limb lengths make hybrid IK repeatedly lower its whole body during crawling.
RETARGET = "rotation"
HEIGHT_RATIO = None

# Degrees about the avatar's x, y, z axes (x adjusts forward/backward tilt).
REST_OFFSETS = {"spine": (-15.0, 0.0, 0.0)}
