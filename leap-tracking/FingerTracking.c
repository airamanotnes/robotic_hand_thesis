/* Copyright (C) 2012-2017 Ultraleap Limited. All rights reserved. */

#include <stdio.h>
#include <stdlib.h>
#include <math.h>

#ifdef _WIN32
#include <Windows.h>
#else
#include <unistd.h>
#endif

#include "LeapC.h"
#include "ExampleConnection.h"

int64_t lastFrameID = 0;


/* -------------------------------------------------------
   Calculate angle between two bones
   ------------------------------------------------------- */
float angleBetweenBones(LEAP_BONE bone1, LEAP_BONE bone2)
{
    // Direction of first bone
    float ax = bone1.next_joint.x - bone1.prev_joint.x;
    float ay = bone1.next_joint.y - bone1.prev_joint.y;
    float az = bone1.next_joint.z - bone1.prev_joint.z;

    // Direction of second bone
    float bx = bone2.next_joint.x - bone2.prev_joint.x;
    float by = bone2.next_joint.y - bone2.prev_joint.y;
    float bz = bone2.next_joint.z - bone2.prev_joint.z;

    // Dot product
    float dot = ax * bx + ay * by + az * bz;

    // Lengths
    float magA = sqrtf(ax * ax + ay * ay + az * az);
    float magB = sqrtf(bx * bx + by * by + bz * bz);

    if (magA == 0 || magB == 0)
        return 0.0f;

    float cosAngle = dot / (magA * magB);

    // Protect acos() against floating point rounding errors
    if (cosAngle > 1.0f)
        cosAngle = 1.0f;

    if (cosAngle < -1.0f)
        cosAngle = -1.0f;

    // radians -> degrees
    return acosf(cosAngle) * 180.0f / 3.14159265f;
}


/* -------------------------------------------------------
   Calculate total finger bend
   ------------------------------------------------------- */
float fingerBend(LEAP_DIGIT* finger, int isThumb)
{
    if (isThumb) {
        /*
          Leap's thumb has a zero-length metacarpal,
          so don't use it.
        */
        float joint1 =
            angleBetweenBones(finger->proximal,
                              finger->intermediate);

        float joint2 =
            angleBetweenBones(finger->intermediate,
                              finger->distal);

        return joint1 + joint2;
    }

    /*
       Other fingers:
       metacarpal -> proximal
       proximal   -> intermediate
       intermediate -> distal
    */

    float joint1 =
        angleBetweenBones(finger->metacarpal,
                          finger->proximal);

    float joint2 =
        angleBetweenBones(finger->proximal,
                          finger->intermediate);

    float joint3 =
        angleBetweenBones(finger->intermediate,
                          finger->distal);

    return joint1 + joint2 + joint3;
}


int main(int argc, char** argv)
{
    OpenConnection();

    while (!IsConnected)
        millisleep(100);

    printf("Connected.\n");

    LEAP_DEVICE_INFO* deviceProps = GetDeviceProperties();

    if (deviceProps)
        printf("Using device %s.\n", deviceProps->serial);


    for (;;)
    {
        LEAP_TRACKING_EVENT* frame = GetFrame();

        if (frame &&
            frame->tracking_frame_id > lastFrameID)
        {
            lastFrameID = frame->tracking_frame_id;

            /*
              Only print every 5 frames so the terminal
              isn't completely flooded.
            */
            if (frame->tracking_frame_id % 5 != 0)
                continue;


            if (frame->nHands == 0)
            {
                printf("No hand detected\n");
                continue;
            }


            for (uint32_t h = 0; h < frame->nHands; h++)
            {
                LEAP_HAND* hand = &frame->pHands[h];


                float thumb =
                    fingerBend(&hand->thumb, 1);

                float index =
                    fingerBend(&hand->index, 0);

                float middle =
                    fingerBend(&hand->middle, 0);

                float ring =
                    fingerBend(&hand->ring, 0);

                float pinky =
                    fingerBend(&hand->pinky, 0);


                printf(
                    "%s | Thumb: %6.1f  "
                    "Index: %6.1f  "
                    "Middle: %6.1f  "
                    "Ring: %6.1f  "
                    "Pinky: %6.1f\n",

                    (hand->type == eLeapHandType_Left
                        ? "LEFT "
                        : "RIGHT"),

                    thumb,
                    index,
                    middle,
                    ring,
                    pinky
                );
            }
        }
    }

    return 0;
}